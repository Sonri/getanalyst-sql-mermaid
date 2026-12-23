import { test, expect } from "@playwright/test";

test("основной сценарий: элементы до ввода и полный результат после генерации", async ({ page }) => {
  const pageErrors = [];
  const local404s = [];
  // Внешний Mermaid Ink намеренно отклонён: проверяем обязательный локальный fallback.
  await page.route("https://mermaid.ink/**", (route) => route.abort());
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("response", (response) => {
    if (response.url().startsWith("http://127.0.0.1:4173") && response.status() === 404) local404s.push(response.url());
  });

  await page.goto("/");
  await expect(page.getByLabel("Вопрос к данным")).toBeVisible();
  await expect(page.getByLabel("Модель LLM")).toBeVisible();
  await expect(page.locator("#model option")).toHaveCount(4);
  await expect(page.getByLabel("Модель LLM")).toHaveValue("gpt-4.1-mini");
  await expect(page.getByLabel("Температура")).toBeVisible();
  await expect(page.locator("#results")).toBeHidden();

  const examples = [
    ["Клиенты с 3+ заказами", /больше 3 заказов/],
    ["Товары без заказов", /ни разу не заказывали/],
    ["Выручка по месяцам", /последний год/]
  ];
  for (const [name, value] of examples) {
    await page.getByRole("button", { name, exact: true }).click();
    await expect(page.getByLabel("Вопрос к данным")).toHaveValue(value);
  }
  await page.getByRole("button", { name: "Клиенты с 3+ заказами", exact: true }).click();
  await page.getByRole("button", { name: "Сгенерировать", exact: true }).click();
  await expect(page.locator("#results")).toBeVisible();
  await expect(page.locator("#schema-title")).toHaveText("Клиенты и их заказы");
  await expect(page.locator("#sql-output")).toContainText("HAVING COUNT(o.order_id) > 3");
  await expect(page.locator("#mode-badge")).toHaveText("Демо без LLM");
  await expect(page.locator("#schema-grid article")).toHaveCount(2);
  await expect(page.locator("#local-diagram svg")).toBeVisible({ timeout: 45000 });
  await expect(page.locator("#diagram-notice")).toContainText("построена локально");
  await page.screenshot({ path: "test-results/desktop.png", fullPage: true });

  await page.getByRole("button", { name: "Копировать", exact: true }).click();
  await expect(page.locator("#toast")).toHaveText("SQL скопирован");
  await page.locator(".mermaid-details summary").click();
  await expect(page.locator("#mermaid-output")).toContainText("erDiagram");
  expect(pageErrors).toEqual([]);
  expect(local404s).toEqual([]);
});

test("пустой ввод и ошибка сервера доступны пользователю", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Сгенерировать", exact: true }).click();
  await expect(page.locator("#form-error")).toHaveText("Введите вопрос к данным.");
  await page.route("**/api/generate", (route) => route.fulfill({ status: 422, contentType: "application/json", body: JSON.stringify({ error: "Вопрос не относится к анализу данных." }) }));
  await page.getByLabel("Вопрос к данным").fill("Напиши стихотворение про море");
  await page.getByRole("button", { name: "Сгенерировать", exact: true }).click();
  await expect(page.locator("#form-error")).toHaveText("Вопрос не относится к анализу данных.");
});

test("зависший сторонний HUD не блокирует запуск приложения", async ({ page }) => {
  const pageErrors = [];
  let releaseHud;
  const hudGate = new Promise((resolve) => { releaseHud = resolve; });
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.route("http://127.0.0.1:4173/", async (route) => {
    const response = await route.fetch();
    const html = await response.text();
    await route.fulfill({ response, body: html.replace("</body>", '<script src="/hanging-hud.js"></script></body>') });
  });
  await page.route("**/hanging-hud.js", async (route) => {
    await hudGate;
    await route.abort();
  });
  try {
    await page.goto("/", { waitUntil: "commit" });
    await expect(page.locator("#model option")).toHaveCount(4, { timeout: 5000 });
    await page.getByRole("button", { name: "Клиенты с 3+ заказами", exact: true }).click();
    await expect(page.getByLabel("Вопрос к данным")).toHaveValue(/больше 3 заказов/);
    expect(pageErrors).toEqual([]);
  } finally {
    releaseHud();
  }
});

test("мобильный viewport не имеет горизонтального скролла", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.route("https://mermaid.ink/**", (route) => route.abort());
  await page.goto("/");
  await page.getByRole("button", { name: "Клиенты с 3+ заказами" }).click();
  await page.getByRole("button", { name: "Сгенерировать", exact: true }).click();
  await expect(page.locator("#results")).toBeVisible();
  await page.locator("#diagram-image:visible, #local-diagram svg:visible").first().waitFor({ timeout: 45000 });
  const dimensions = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
  expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.client);
  await page.screenshot({ path: "test-results/mobile.png", fullPage: true });
});
