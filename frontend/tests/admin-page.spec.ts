import { test, expect, type APIRequestContext } from "@playwright/test";

const password = "Browser-password-123";
async function api(request: APIRequestContext, path: string, method = "GET", data?: unknown) {
  const csrf = (await request.storageState()).cookies.find(c => c.name === "scriptwriting_csrf")?.value;
  return request.fetch(`/api/v1${path}`, {
    method, data, headers: csrf ? { "X-CSRF-Token": csrf } : {},
  });
}
async function admin(request: APIRequestContext) {
  const boot = await api(request, "/admin/bootstrap", "POST", { username: "browseradmin", password });
  expect([201, 409]).toContain(boot.status());
  expect((await api(request, "/auth/login", "POST", {
    username: "browseradmin", password: boot.status() === 201 ? password : password + "-changed",
  })).status()).toBe(200);
  if (boot.status() === 201)
    expect((await api(request, "/auth/change-password", "POST", {
      current_password: password, new_password: password + "-changed",
    })).status()).toBe(200);
}

test("平台管理是主导航页面，作品入口及退出登录保持正确状态", async ({ page }) => {
  await admin(page.request);
  const response = await api(page.request, "/works", "POST", { title: "独立管理导航测试作品" });
  expect(response.status()).toBe(201);
  const work = await response.json();
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "创作空间导航" });
  await expect(nav.getByRole("button")).toHaveCount(5);
  await nav.getByRole("button", { name: "平台管理", exact: true }).click();
  await expect(page.getByRole("main")).toContainText("平台管理");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(nav.locator("[aria-current=page]")).toHaveText("平台管理");
  for (const name of ["模型配置", "剧本模板", "审计与备份", "账号管理"])
    await page.locator(".admin-tabs").getByRole("button", { name, exact: true }).click();
  for (const name of ["我的作品", "剧本模板", "团队协作", "回收站"]) {
    await nav.getByRole("button", { name, exact: true }).click();
    await expect(nav.locator("[aria-current=page]")).toHaveText(name);
    await expect(page.locator(".admin-tabs")).toHaveCount(0);
  }
  await page.goto(`/#work/${work.id}`);
  await page.reload();
  await expect(page.getByRole("heading", { name: work.title, exact: true })).toBeVisible();
  await nav.getByRole("button", { name: "平台管理", exact: true }).click();
  await expect(page.getByRole("heading", { name: "平台管理", exact: true })).toBeVisible();
  expect(new URL(page.url()).hash).toBe("");
  await page.getByRole("button", { name: "账户设置" }).click();
  await expect(page.getByRole("dialog").getByRole("button", { name: "平台管理", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "退出登录", exact: true }).click();
  await expect(page.getByRole("button", { name: "进入创作空间" })).toBeVisible();
  await expect(page.locator(".admin-tabs")).toHaveCount(0);
  await page.getByLabel("账号", { exact: true }).fill("browseradmin");
  await page.getByLabel("密码", { exact: true }).fill(password + "-changed");
  await page.getByRole("button", { name: "进入创作空间" }).click();
  await expect(nav.locator("[aria-current=page]")).toHaveText("我的作品");
});

test("普通用户和示例模式无管理入口，管理权限与私有作品边界不变", async ({ page, browser }) => {
  await admin(page.request);
  const created = await api(page.request, "/admin/users", "POST", { username: "admin-page-writer", password });
  expect(created.status()).toBe(201);
  const writer = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  expect((await api(writer.request, "/auth/login", "POST", { username: "admin-page-writer", password })).status()).toBe(200);
  expect((await api(writer.request, "/admin/users")).status()).toBe(403);
  expect((await api(writer.request, "/auth/change-password", "POST", {
    current_password: password, new_password: password + "-changed",
  })).status()).toBe(200);
  const workResponse = await api(writer.request, "/works", "POST", { title: "普通用户私有导航测试作品" });
  expect(workResponse.status()).toBe(201);
  const work = await workResponse.json();
  expect((await api(page.request, `/works/${work.id}`)).status()).toBe(403);
  for (const path of ["/admin/users", "/admin/model-configs", "/admin/templates", "/admin/audit", "/admin/backups"])
    expect((await api(writer.request, path)).status()).toBe(403);
  expect((await api(writer.request, "/admin/backups", "POST")).status()).toBe(403);
  const writerPage = await writer.newPage();
  await writerPage.goto("/#admin");
  await expect(writerPage.getByRole("navigation").getByRole("button")).toHaveCount(4);
  await expect(writerPage.getByRole("button", { name: "平台管理", exact: true })).toHaveCount(0);
  await expect(writerPage.locator(".admin-tabs")).toHaveCount(0);
  await page.goto("/?demo=1");
  await expect(page.getByRole("navigation").getByRole("button")).toHaveCount(4);
  await expect(page.getByRole("button", { name: "平台管理", exact: true })).toHaveCount(0);
  await writer.close();
});
