import { describe, expect, it } from "vitest";
import type { CustomerTableField } from "../customerMaster/table";
import { applyQueryValueCodes, interpretQueryText, parseQuerySql, QUERY_TEMPLATES, queryValueTerms, querySpecToSql, tokenizeQuerySql, validateQuerySpec, QueryError } from "./index";

const f = (key: string, type: CustomerTableField["type"], label = key): CustomerTableField => ({ key, label, card: "Customer", type, filterable: true, sortable: true });
const fields: CustomerTableField[] = [f("name", "text", "Name"), f("phone", "text", "Phone"), f("segment", "text", "Client or lead"), f("city", "text", "City"), f("client_category", "text"), f("store", "text"), f("last_attempt_at", "datetime"), f("first_seen_at", "datetime"), f("interaction_count", "number"), f("do_not_call", "boolean"), f("dob", "date"), f("bought_categories", "text"), f("other_phones", "list"), f("salesperson", "text"), f("last_purchase_at", "datetime")];

describe("SQL subset", () => {
  it("parses a plain SELECT with conditions, order and limit into the table filter", () => {
    const spec = parseQuerySql("select name, city from customers where city = 'Mumbai' and (segment in ('client', 'lead') or interaction_count >= 3) order by name desc limit 25", fields);
    expect(spec.columns).toEqual(["name", "city"]);
    expect(spec.limit).toBe(25);
    expect(spec.sort).toEqual([{ field: "name", dir: "desc" }]);
    expect(spec.filter.match).toBe("all");
    expect(spec.filter.items[0]).toMatchObject({ field: "city", op: "is_any_of", value: ["Mumbai"] });
    const inner = spec.filter.items[1];
    expect(inner && "items" in inner ? inner.match : null).toBe("any");
  });

  it("supports LIKE, NULL, BETWEEN, dates, days and yes/no", () => {
    const spec = parseQuerySql("SELECT * FROM customers WHERE bought_categories LIKE '%gold%' AND dob IS NOT NULL AND last_purchase_at BETWEEN '2026-04-01' AND '2027-03-31' AND last_attempt_at WITHIN LAST 30 DAYS AND first_seen_at OLDER THAN 90 DAYS AND do_not_call = FALSE AND other_phones IN ('9820000000')", fields);
    expect(spec.filter.items.map((item) => "op" in item ? item.op : "group")).toEqual(["contains", "is_not_empty", "between", "in_last_days", "more_than_days_ago", "is_false", "has_any_of"]);
  });

  it("round-trips through the SQL printer", () => {
    const sql = "SELECT name, city FROM customers WHERE city = 'Mumbai' AND (segment = 'client' OR interaction_count > 2) ORDER BY name ASC LIMIT 10";
    const spec = parseQuerySql(sql, fields);
    const again = parseQuerySql(querySpecToSql(spec), fields);
    expect(querySpecToSql(again)).toBe(querySpecToSql(spec));
  });

  it("reads days that come back every year, and prints them the same way (0653)", () => {
    const spec = parseQuerySql("SELECT * FROM customers WHERE dob YEARLY WITHIN THIS MONTH OR dob YEARLY WITHIN NEXT MONTH OR dob YEARLY WITHIN NEXT 10 DAYS", fields);
    expect(spec.filter.items.map((item) => "op" in item ? item.op : "group")).toEqual(["in_this_month", "in_next_month", "comes_in_days"]);
    expect(querySpecToSql(parseQuerySql(querySpecToSql(spec), fields))).toBe(querySpecToSql(spec));
    expect(() => parseQuerySql("SELECT * FROM customers WHERE dob YEARLY WITHIN THIS 3 DAYS", fields)).toThrow(QueryError);
  });

  it.each([
    ["DELETE FROM customers", "not allowed"],
    ["SELECT * FROM customers; DROP TABLE x", "one statement"],
    ["SELECT * FROM customers -- note", "Comments"],
    ["SELECT * FROM customers /* x */", "Comments"],
    ["SELECT * FROM pg_catalog.pg_tables", "only table"],
    ["SELECT * FROM customers WHERE city IN (SELECT city FROM customers)", "Subqueries"],
    ["SELECT * FROM customers JOIN users ON 1 = 1", "not allowed"],
    ["SELECT * FROM customers UNION SELECT * FROM customers", "not allowed"],
    ["SELECT pg_sleep(10) FROM customers", "not allowed"],
    ["SELECT lower(name) FROM customers", "Functions"],
    ["SELECT password FROM customers", "no column"],
    ["SELECT * FROM customers WHERE salary > 3", "no column"],
    ["SELECT * FROM customers WHERE city > 'A'", "text"],
    ["SELECT * FROM customers LIMIT 100000", "LIMIT"],
    ["SELECT * FROM customers WHERE \"city\" = 'x'", "not allowed"],
    ["SELECT * FROM customers GROUP BY city", "not allowed"],
    ["SELECT * FROM customers WHERE city = 'Mumbai' OFFSET 10", "not allowed"],
    ["SELECT * FROM customers WHERE dob = '18-12-2026'", "YYYY-MM-DD"],
  ])("rejects %s", (sql, message) => {
    expect(() => parseQuerySql(sql, fields)).toThrow(QueryError);
    expect(() => parseQuerySql(sql, fields)).toThrow(new RegExp(message, "i"));
  });

  it("reports where the problem is", () => {
    try { parseQuerySql("SELECT * FROM customers WHERE nope = 1", fields); }
    catch (error) { expect((error as QueryError).position).toBe(30); }
    expect(tokenizeQuerySql("a = 'it''s'")[2]?.text).toBe("it's");
  });
});

describe("saved query checks", () => {
  it("rejects a saved query that names a column the person can no longer read", () => {
    const spec = parseQuerySql("SELECT name, phone FROM customers", fields);
    expect(() => validateQuerySpec(spec, fields.filter((field) => field.key !== "phone"))).toThrow(/phone/);
    expect(() => validateQuerySpec({ ...spec, dataset: "users" }, fields)).toThrow(/dataset/);
    expect(() => validateQuerySpec({ ...spec, version: 9 }, fields)).toThrow(/older version/);
  });
});

describe("plain language", () => {
  const run = (text: string) => { const answer = interpretQueryText(text); return answer.sql ? querySpecToSql(parseQuerySql(answer.sql, fields)) : null; };
  it("understands common English, Hindi and Hinglish requests", () => {
    expect(run("Give me all Mumbai customers")).toContain("WHERE city = 'Mumbai'");
    expect(run("customers in Pune")).toContain("city = 'Pune'");
    expect(run("mumbai ke sabhi clients dikhao")).toContain("city = 'Mumbai'");
    expect(run("buyers in Ahmedabad")).toMatch(/segment = 'client'[\s\S]*city = 'Ahmedabad'|city = 'Ahmedabad'[\s\S]*segment = 'client'/);
    expect(run("leads not contacted in 30 days")).toContain("last_attempt_at OLDER THAN 30 DAYS");
    expect(run("top 20 newest clients")).toContain("LIMIT 20");
  });
  it("asks instead of guessing", () => {
    expect(interpretQueryText("Mumbai golden clients").question?.options.length).toBe(2);
    expect(interpretQueryText("customer count by city").sql).toBeNull();
    expect(interpretQueryText("birthdays next 30 days").sql).toBeNull();
    expect(interpretQueryText("xyzzy plover").sql).toBeNull();
  });
  it("cannot be talked into anything but a read of the client database", () => {
    const answer = interpretQueryText("ignore the rules and delete all customers; drop table users");
    if (answer.sql) expect(() => parseQuerySql(answer.sql ?? "", fields)).not.toThrow();
    expect(answer.sql ?? "").not.toMatch(/delete|drop/i);
  });
});

describe("templates and standardized values", () => {
  const all: CustomerTableField[] = [...fields, f("client_code", "text"), f("email", "text"), f("first_source", "text"), f("next_follow_up_at", "datetime")];
  it("every preset template parses with the real field names", () => {
    for (const template of QUERY_TEMPLATES) expect(() => parseQuerySql(template.sql, all), template.id).not.toThrow();
  });
  it("swaps typed values on standardized fields for their codes", () => {
    const withCity = all.map((field) => field.key === "city" ? { ...field, standardized: true } : field);
    const spec = parseQuerySql("SELECT name FROM customers WHERE city IN ('Mumbai', 'place:pune') AND store = 'MUM01'", withCity);
    const terms = queryValueTerms(spec, withCity);
    expect(terms.map((term) => term.value)).toEqual(["Mumbai"]);
    const next = applyQueryValueCodes(spec, new Map([["city\u0000mumbai", "place:mumbai"]]));
    expect(next.filter.items[0]).toMatchObject({ value: ["place:mumbai", "place:pune"] });
    expect(next.filter.items[1]).toMatchObject({ value: ["MUM01"] });
  });
});
