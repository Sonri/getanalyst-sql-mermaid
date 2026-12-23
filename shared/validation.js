import { appConfig } from "./config.js";

export class UserInputError extends Error {
  constructor(message) {
    super(message);
    this.name = "UserInputError";
    this.status = 422;
  }
}

export class GenerationError extends Error {
  constructor(message) {
    super(message);
    this.name = "GenerationError";
    this.status = 502;
  }
}

const identifier = /^[a-z][a-z0-9_]{0,62}$/;
const allowedTypes = new Set(["integer", "bigint", "numeric", "text", "boolean", "date", "timestamp", "uuid"]);
const forbiddenSql = /\b(?:INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|CREATE|GRANT|REVOKE|COPY|CALL|DO|MERGE|EXECUTE|VACUUM|ANALYZE|SET|INTO|PG_SLEEP|DBLINK)\b/i;

export function validateRequest(body) {
  const question = typeof body?.question === "string" ? body.question.trim() : "";
  const temperature = Number(body?.temperature);
  const model = typeof body?.model === "string" ? body.model : "";
  if (question.length < 3) throw new UserInputError("Опишите, какие данные нужно получить.");
  if (question.length > appConfig.app.questionMaxLength) {
    throw new UserInputError(`Сократите вопрос до ${appConfig.app.questionMaxLength} символов.`);
  }
  if (!appConfig.llm.models.some((item) => item.id === model)) {
    throw new UserInputError("Выберите модель из списка в config.json.");
  }
  if (!Number.isFinite(temperature) || temperature < 0 || temperature > 1) {
    throw new UserInputError("Температура должна быть в диапазоне от 0 до 1.");
  }
  return { question, model, temperature };
}

export function extractJson(text) {
  if (typeof text !== "string" || !text.trim()) {
    throw new GenerationError("LLM вернула пустой ответ.");
  }
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        // Ниже возвращаем единое безопасное сообщение без исходного ответа.
      }
    }
    throw new GenerationError("Не удалось разобрать JSON от LLM.");
  }
}

export function validateReadOnlySql(value) {
  let sql = typeof value === "string" ? value.trim() : "";
  sql = sql.replace(/^```(?:sql)?\s*/i, "").replace(/\s*```$/, "").trim();
  if (!sql || sql.length > 12000) throw new GenerationError("SQL пуст или слишком длинный.");
  if (sql.includes("--") || sql.includes("/*") || sql.includes("*/")) {
    throw new GenerationError("SQL-комментарии запрещены.");
  }
  sql = sql.replace(/;\s*$/, "");
  if (sql.includes(";")) throw new GenerationError("Разрешён только один SQL-оператор.");
  if (!/^(?:SELECT|WITH)\b/i.test(sql)) throw new GenerationError("Разрешены только SELECT и WITH ... SELECT.");
  if (forbiddenSql.test(sql)) throw new GenerationError("SQL содержит запрещённую операцию записи или управления.");
  return `${sql};`;
}

function validateSchema(result) {
  if (!result.schemaTitle?.trim()) throw new GenerationError("Не заполнено название схемы.");
  if (!Array.isArray(result.tables) || result.tables.length < 2 || result.tables.length > 5) {
    throw new GenerationError("Схема должна содержать от 2 до 5 таблиц.");
  }
  const tableMap = new Map();
  for (const table of result.tables) {
    if (!identifier.test(table.name || "") || tableMap.has(table.name)) {
      throw new GenerationError("Имена таблиц должны быть уникальными snake_case идентификаторами.");
    }
    if (!Array.isArray(table.columns) || table.columns.length < 1 || table.columns.length > 12) {
      throw new GenerationError(`Некорректное число полей в таблице ${table.name}.`);
    }
    const columns = new Map();
    for (const column of table.columns) {
      if (!identifier.test(column.name || "") || columns.has(column.name)) {
        throw new GenerationError(`Некорректные или повторяющиеся поля в таблице ${table.name}.`);
      }
      if (!["PK", "FK", "NONE"].includes(column.key) || !allowedTypes.has(column.type)) {
        throw new GenerationError(`Неизвестный тип или ключ у поля ${table.name}.${column.name}.`);
      }
      if (typeof table.description !== "string" || typeof column.description !== "string") {
        throw new GenerationError("Описания таблиц и полей должны быть строками.");
      }
      columns.set(column.name, column);
    }
    if ([...columns.values()].filter((column) => column.key === "PK").length !== 1) {
      throw new GenerationError(`Таблица ${table.name} должна иметь ровно один PK.`);
    }
    tableMap.set(table.name, { ...table, columns: [...columns.values()] });
  }
  if (!Array.isArray(result.relationships) || result.relationships.length < 1) {
    throw new GenerationError("В схеме должна быть хотя бы одна связь.");
  }
  const linkedForeignKeys = new Set();
  for (const relation of result.relationships) {
    const parent = tableMap.get(relation.parentTable)?.columns.find((column) => column.name === relation.parentColumn);
    const child = tableMap.get(relation.childTable)?.columns.find((column) => column.name === relation.childColumn);
    if (parent?.key !== "PK" || child?.key !== "FK" || relation.parentTable === relation.childTable) {
      throw new GenerationError("Связь должна соединять PK родительской и FK другой таблицы.");
    }
    linkedForeignKeys.add(`${relation.childTable}.${relation.childColumn}`);
  }
  for (const table of tableMap.values()) {
    for (const column of table.columns) {
      if (column.key === "FK" && !linkedForeignKeys.has(`${table.name}.${column.name}`)) {
        throw new GenerationError(`FK ${table.name}.${column.name} не описан в relationships.`);
      }
    }
  }
  return tableMap;
}

function validateSqlReferences(sql, tableMap) {
  const reserved = new Set(["JOIN", "WHERE", "GROUP", "ORDER", "HAVING", "LIMIT", "OFFSET", "ON", "LEFT", "RIGHT", "INNER", "OUTER", "FULL", "CROSS"]);
  const aliases = new Map();
  // CTE — временный набор строк, а не таблица схемы: его имя разрешаем в FROM/JOIN,
  // но состав выходных полей здесь не выводим. Таблицы внутри CTE проверяются общим циклом.
  const ctes = new Set([...sql.matchAll(/\b(?:WITH|,)\s*(?:RECURSIVE\s+)?([a-z][a-z0-9_]*)\s+AS\s*\(/gi)]
    .map((match) => match[1].toLowerCase()));
  // Ключевое слово после имени таблицы нельзя поглощать как алиас: иначе JOIN теряется.
  const tablePattern = /\b(?:FROM|JOIN)\s+([a-z][a-z0-9_]*)(?:\s+(?:AS\s+)?(?!(?:JOIN|WHERE|GROUP|ORDER|HAVING|LIMIT|OFFSET|ON|LEFT|RIGHT|INNER|OUTER|FULL|CROSS)\b)([a-z][a-z0-9_]*))?/gi;
  for (const match of sql.matchAll(tablePattern)) {
    const table = match[1].toLowerCase();
    let alias = match[2]?.toLowerCase();
    if (reserved.has(alias?.toUpperCase())) alias = undefined;
    if (!tableMap.has(table) && !ctes.has(table)) throw new GenerationError(`SQL использует неизвестную таблицу ${table}.`);
    const schemaTable = tableMap.has(table) ? table : null;
    aliases.set(table, schemaTable);
    if (alias) aliases.set(alias, schemaTable);
  }
  for (const match of sql.matchAll(/\b([a-z][a-z0-9_]*)\.([a-z][a-z0-9_]*)\b/gi)) {
    const qualifier = match[1].toLowerCase();
    const column = match[2].toLowerCase();
    if (!aliases.has(qualifier)) throw new GenerationError(`SQL использует неизвестный алиас ${qualifier}.`);
    const table = aliases.get(qualifier);
    if (table === null) continue;
    if (!tableMap.get(table).columns.some((item) => item.name === column)) {
      throw new GenerationError(`Поле ${qualifier}.${column} отсутствует в схеме.`);
    }
  }
}

export function validateGeneration(result) {
  if (!result || typeof result.relevant !== "boolean") {
    throw new GenerationError("Ответ LLM не содержит признак relevant.");
  }
  if (!result.relevant) {
    throw new UserInputError(result.error?.trim() || "Вопрос не относится к анализу данных.");
  }
  const tableMap = validateSchema(result);
  const sql = validateReadOnlySql(result.sql);
  validateSqlReferences(sql, tableMap);
  if (![...tableMap.keys()].some((table) => new RegExp(`\\b${table}\\b`, "i").test(sql))) {
    throw new GenerationError("SQL не ссылается ни на одну таблицу созданной схемы.");
  }
  if (typeof result.explanation !== "string" || !result.explanation.trim() || result.explanation.length > 2000) {
    throw new GenerationError("Пояснение отсутствует или слишком длинное.");
  }
  if (typeof result.assumptions !== "string" || !result.assumptions.trim() || result.assumptions.length > 1000) {
    throw new GenerationError("Допущения отсутствуют или слишком длинные.");
  }
  return { ...result, sql, explanation: result.explanation.trim(), assumptions: result.assumptions.trim() };
}
