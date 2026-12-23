"""Локальные тесты Python-прототипа без обращения к платному LLM API."""

import json
import unittest
from unittest.mock import patch

import core


def valid_result():
    return {
        "relevant": True,
        "error": "",
        "schemaTitle": "Клиенты и заказы",
        "tables": [
            {"name": "customers", "description": "Клиенты", "columns": [
                {"name": "customer_id", "type": "integer", "key": "PK", "description": "ID"},
                {"name": "full_name", "type": "text", "key": "NONE", "description": "Имя"},
            ]},
            {"name": "orders", "description": "Заказы", "columns": [
                {"name": "order_id", "type": "integer", "key": "PK", "description": "ID"},
                {"name": "customer_id", "type": "integer", "key": "FK", "description": "Клиент"},
            ]},
        ],
        "relationships": [{"parentTable": "customers", "parentColumn": "customer_id", "childTable": "orders", "childColumn": "customer_id", "label": "places"}],
        "sql": "SELECT c.customer_id, COUNT(o.order_id) FROM customers c JOIN orders o ON o.customer_id = c.customer_id GROUP BY c.customer_id HAVING COUNT(o.order_id) > 3;",
        "explanation": "Запрос считает заказы каждого клиента. Фильтр HAVING оставляет группы больше трёх.",
        "assumptions": "Схема учебная; учитываются все статусы заказов.",
    }


class CoreTests(unittest.TestCase):
    def test_read_only_sql(self):
        self.assertEqual(core.validate_sql("SELECT 1"), "SELECT 1;")
        for sql in ("DROP TABLE orders", "SELECT 1; SELECT 2", "SELECT 1 -- x", "SELECT * INTO x FROM orders"):
            with self.subTest(sql=sql), self.assertRaises(core.GenerationError):
                core.validate_sql(sql)

    def test_schema_and_mermaid(self):
        result = core.validate_result(valid_result())
        mermaid = core.build_mermaid(result)
        self.assertIn("CUSTOMERS ||--o{ ORDERS : places", mermaid)
        self.assertIn("int customer_id PK", mermaid)
        self.assertTrue(core.mermaid_urls(mermaid)["imageUrl"].startswith("https://mermaid.ink/svg/pako:"))

    def test_unlinked_fk_rejected(self):
        result = valid_result()
        result["relationships"] = []
        with self.assertRaises(core.GenerationError):
            core.validate_result(result)

    def test_unknown_sql_column_rejected(self):
        result = valid_result()
        result["sql"] = "SELECT c.middle_name FROM customers c;"
        with self.assertRaisesRegex(core.GenerationError, "отсутствует в схеме"):
            core.validate_result(result)

    def test_join_without_aliases(self):
        result = valid_result()
        result["sql"] = (
            "SELECT customers.customer_id, customers.full_name, COUNT(orders.order_id) "
            "FROM customers JOIN orders ON customers.customer_id = orders.customer_id "
            "GROUP BY customers.customer_id, customers.full_name HAVING COUNT(orders.order_id) > 3;"
        )
        self.assertIn("HAVING", core.validate_result(result)["sql"])

    def test_cte_and_unknown_inner_table(self):
        result = valid_result()
        result["sql"] = "WITH x AS (SELECT customer_id FROM customers) SELECT x.customer_id FROM x;"
        self.assertTrue(core.validate_result(result)["sql"].startswith("WITH x AS"))
        result["sql"] = "WITH x AS (SELECT customer_id FROM missing_table) SELECT x.customer_id FROM x;"
        with self.assertRaisesRegex(core.GenerationError, "неизвестную таблицу missing_table"):
            core.validate_result(result)

    def test_json_fence(self):
        self.assertEqual(core.extract_json(f"```json\n{json.dumps(valid_result())}\n```")["schemaTitle"], "Клиенты и заказы")

    @patch("core.call_llm")
    def test_full_generation_with_mocked_llm(self, call_llm):
        call_llm.return_value = json.dumps(valid_result())
        result = core.generate("Показать клиентов с больше чем тремя заказами", "gpt-4.1-mini", 0.1)
        self.assertIn("HAVING", result["sql"])
        self.assertEqual(call_llm.call_count, 1)


if __name__ == "__main__":
    unittest.main()
