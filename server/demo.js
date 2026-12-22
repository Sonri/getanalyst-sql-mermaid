// Детерминированный ответ для локальной проверки UI; явно помечается как демо.
export const demoResult = {
  relevant: true,
  error: "",
  schemaTitle: "Клиенты и их заказы",
  tables: [
    {
      name: "customers",
      description: "Покупатели интернет-магазина",
      columns: [
        { name: "customer_id", type: "integer", key: "PK", description: "Идентификатор клиента" },
        { name: "full_name", type: "text", key: "NONE", description: "Фамилия, имя и отчество" },
        { name: "email", type: "text", key: "NONE", description: "Контактный адрес" },
        { name: "registered_at", type: "timestamp", key: "NONE", description: "Дата регистрации" }
      ]
    },
    {
      name: "orders",
      description: "Оформленные заказы клиентов",
      columns: [
        { name: "order_id", type: "integer", key: "PK", description: "Идентификатор заказа" },
        { name: "customer_id", type: "integer", key: "FK", description: "Ссылка на клиента" },
        { name: "ordered_at", type: "timestamp", key: "NONE", description: "Момент оформления" },
        { name: "status", type: "text", key: "NONE", description: "Текущий статус заказа" },
        { name: "total_amount", type: "numeric", key: "NONE", description: "Итоговая стоимость" }
      ]
    }
  ],
  relationships: [
    {
      parentTable: "customers",
      parentColumn: "customer_id",
      childTable: "orders",
      childColumn: "customer_id",
      label: "places"
    }
  ],
  sql: `SELECT
    c.customer_id,
    c.full_name,
    c.email,
    COUNT(o.order_id) AS orders_count
FROM customers AS c
JOIN orders AS o ON o.customer_id = c.customer_id
GROUP BY c.customer_id, c.full_name, c.email
HAVING COUNT(o.order_id) > 3
ORDER BY orders_count DESC;`,
  explanation: "Запрос соединяет клиентов с их заказами и группирует строки по клиенту. Агрегат COUNT считает заказы, HAVING оставляет только группы с количеством больше трёх, а сортировка показывает самых активных клиентов первыми.",
  assumptions: "Учитываются заказы во всех статусах, включая отменённые. Схема учебная: в реальной БД правило фильтрации статусов и набор возвращаемых полей могут отличаться."
};
