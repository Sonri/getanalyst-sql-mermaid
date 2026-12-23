import test from "node:test";
import assert from "node:assert/strict";
import { demoResult } from "../server/demo.js";
import { handleGenerate } from "../server/generate.js";
import { buildMermaidEr, mermaidUrls } from "../shared/mermaid.js";
import { extractJson, GenerationError, UserInputError, validateGeneration, validateReadOnlySql, validateRequest } from "../shared/validation.js";

const valid = () => structuredClone(demoResult);
const request = (body) => new Request("http://localhost/api/generate", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body)
});
const validRequest = () => request({ question: "Показать клиентов с более чем тремя заказами", model: "gpt-4.1-mini", temperature: 0.1 });

test("принимает корректный вопрос и отклоняет неизвестную модель", () => {
  assert.equal(validateRequest({ question: "  Сколько заказов?  ", model: "gpt-4.1-mini", temperature: 0 }).question, "Сколько заказов?");
  assert.throws(() => validateRequest({ question: "Сколько заказов?", model: "unknown", temperature: 0 }), UserInputError);
  assert.throws(() => validateRequest({ question: "", model: "gpt-4.1-mini", temperature: 0 }), UserInputError);
});

test("разрешает один SELECT/WITH и запрещает запись, комментарии и multi-statement", () => {
  assert.equal(validateReadOnlySql("SELECT * FROM customers"), "SELECT * FROM customers;");
  assert.equal(validateReadOnlySql("WITH x AS (SELECT 1) SELECT * FROM x;"), "WITH x AS (SELECT 1) SELECT * FROM x;");
  for (const sql of ["DELETE FROM customers", "SELECT 1; DROP TABLE customers", "SELECT * FROM customers -- comment", "SELECT * INTO backup FROM customers", "SELECT pg_sleep(10)"]) {
    assert.throws(() => validateReadOnlySql(sql), GenerationError, sql);
  }
});

test("извлекает JSON из Markdown и проверяет согласованный результат", () => {
  const parsed = extractJson("```json\n" + JSON.stringify(valid()) + "\n```");
  const result = validateGeneration(parsed);
  assert.equal(result.tables.length, 2);
  assert.match(result.sql, /HAVING COUNT/);
});

test("отклоняет SQL с неизвестными полями и таблицами", () => {
  const missingColumn = valid();
  missingColumn.sql = "SELECT c.middle_name FROM customers AS c JOIN orders AS o ON o.customer_id = c.customer_id;";
  assert.throws(() => validateGeneration(missingColumn), /отсутствует в схеме/);
  const unknownTable = valid();
  unknownTable.sql = "SELECT * FROM archive_orders;";
  assert.throws(() => validateGeneration(unknownTable), /неизвестную таблицу/);
});

test("проверяет JOIN без алиасов, не поглощая ключевые слова", () => {
  const withoutAliases = valid();
  withoutAliases.sql = "SELECT customers.customer_id, customers.full_name, COUNT(orders.order_id) AS order_count FROM customers JOIN orders ON customers.customer_id = orders.customer_id GROUP BY customers.customer_id, customers.full_name HAVING COUNT(orders.order_id) > 3;";
  assert.match(validateGeneration(withoutAliases).sql, /HAVING COUNT/);
});

test("разрешает CTE и проверяет таблицы внутри него", () => {
  const withCte = valid();
  withCte.sql = "WITH x AS (SELECT customer_id FROM customers) SELECT x.customer_id FROM x;";
  assert.match(validateGeneration(withCte).sql, /^WITH x AS/);
  withCte.sql = "WITH x AS (SELECT customer_id FROM missing_table) SELECT x.customer_id FROM x;";
  assert.throws(() => validateGeneration(withCte), /неизвестную таблицу missing_table/);
});

test("отклоняет FK без связи и SQL вне схемы", () => {
  const withoutRelation = valid();
  withoutRelation.relationships = [];
  assert.throws(() => validateGeneration(withoutRelation), /хотя бы одна связь/);
  const unknownSql = valid();
  unknownSql.sql = "SELECT 1;";
  assert.throws(() => validateGeneration(unknownSql), /не ссылается/);
});

test("строит Mermaid из JSON и формирует ссылки Mermaid Ink и Live Editor", () => {
  const code = buildMermaidEr(valid());
  assert.match(code, /^erDiagram/);
  assert.match(code, /CUSTOMERS \|\|--o\{ ORDERS : places/);
  assert.match(code, /int customer_id PK/);
  const urls = mermaidUrls(code);
  assert.match(urls.imageUrl, /^https:\/\/mermaid\.ink\/svg\/pako:/);
  assert.match(urls.editorUrl, /^https:\/\/mermaid\.live\/edit#pako:/);
});

test("демо API возвращает полный результат и явный признак demo", async () => {
  const response = await handleGenerate(validRequest(), { DEMO_MODE: "true" });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.meta.demo, true);
  assert.equal(data.tables.length, 2);
  assert.ok(data.diagram.imageUrl);
});

test("без серверного ключа API не вызывает LLM и возвращает 503", async () => {
  const response = await handleGenerate(validRequest(), { DEMO_MODE: "false" });
  assert.equal(response.status, 503);
  assert.match((await response.json()).error, /OPENAI_API_KEY/);
});

test("основной вызов LLM возвращает проверенный результат", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async (_url, options) => {
    const payload = JSON.parse(options.body);
    assert.equal(payload.response_format.type, "json_schema");
    return Response.json({ choices: [{ message: { content: JSON.stringify(valid()) } }] });
  };
  const response = await handleGenerate(validRequest(), { OPENAI_API_KEY: "test-secret", DEMO_MODE: "false" });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).meta.demo, false);
});

test("один ремонт исправляет невалидный SQL", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    const result = valid();
    if (calls === 1) result.sql = "DROP TABLE customers;";
    return Response.json({ choices: [{ message: { content: JSON.stringify(result) } }] });
  };
  const response = await handleGenerate(validRequest(), { OPENAI_API_KEY: "test-secret", DEMO_MODE: "false" });
  assert.equal(response.status, 200);
  assert.equal(calls, 2);
});
