import { deflateSync } from "node:zlib";
import { appConfig } from "./config.js";

const typeMap = {
  integer: "int",
  bigint: "bigint",
  numeric: "numeric",
  text: "string",
  boolean: "boolean",
  date: "date",
  timestamp: "timestamp",
  uuid: "uuid"
};

const entityName = (name) => name.toUpperCase();
const relationLabel = (label) => label.replace(/[^a-zA-Z0-9_]+/g, "_").replace(/^_+|_+$/g, "") || "relates";

// Mermaid строится детерминированно из проверенной схемы, а не генерируется LLM.
export function buildMermaidEr(schema) {
  const lines = ["erDiagram"];
  for (const relation of schema.relationships) {
    lines.push(
      `    ${entityName(relation.parentTable)} ||--o{ ${entityName(relation.childTable)} : ${relationLabel(relation.label)}`
    );
  }
  for (const table of schema.tables) {
    lines.push(`    ${entityName(table.name)} {`);
    for (const column of table.columns) {
      const key = column.key === "NONE" ? "" : ` ${column.key}`;
      lines.push(`        ${typeMap[column.type]} ${column.name}${key}`);
    }
    lines.push("    }");
  }
  return lines.join("\n");
}

export function mermaidUrls(code) {
  const state = JSON.stringify({
    code,
    mermaid: { theme: appConfig.mermaid.theme },
    autoSync: true,
    updateDiagram: true
  });
  const encoded = Buffer.from(deflateSync(state, { level: 9 })).toString("base64url");
  const params = new URLSearchParams({ bgColor: appConfig.mermaid.backgroundColor });
  return {
    // SVG обычно компактнее PNG и сохраняет читаемость при масштабировании.
    imageUrl: `${appConfig.mermaid.baseUrl}/svg/pako:${encoded}?${params}`,
    editorUrl: `${appConfig.mermaid.editorBaseUrl}${encoded}`
  };
}
