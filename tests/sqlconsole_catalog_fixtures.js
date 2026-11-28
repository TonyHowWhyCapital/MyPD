// The objects the live catalog tests create in the throwaway containers, per dialect, and the
// statements that remove them again. Everything lives under the prefix `mypdcat` (a schema of
// that name where the database has schemas, a database of that name on MySQL, names starting
// with it on Oracle) so that nothing a person or another test made is touched. One statement
// per entry: each is sent on its own, so T-SQL needs no GO and PL/SQL no slash.

const mssql = {
  up: [
    'CREATE SCHEMA mypdcat',
    'CREATE SCHEMA mypdcat_two',
    'CREATE TABLE mypdcat.customers (id int NOT NULL PRIMARY KEY, name nvarchar(40) NOT NULL,'
      + ' note nvarchar(max) NULL, price decimal(10,2) NULL, code varchar(12) NULL)',
    'CREATE TABLE mypdcat.Orders (order_id int IDENTITY(1,1) PRIMARY KEY,'
      + ' customer_id int NOT NULL REFERENCES mypdcat.customers (id), total decimal(10,2) NULL)',
    'CREATE INDEX orders_total_idx ON mypdcat.Orders (total)',
    'CREATE UNIQUE INDEX orders_cust_idx ON mypdcat.Orders (customer_id, order_id)',
    'CREATE TABLE mypdcat.[a.b] (x int NOT NULL, y int NOT NULL, PRIMARY KEY (x, y))',
    'CREATE TABLE mypdcat.[order] (id int)',
    'CREATE TABLE mypdcat.memo (id int)',
    'CREATE TABLE mypdcat_two.memo (id int)',
    "EXEC sp_addextendedproperty N'MS_Description', N'the customers', N'SCHEMA', N'mypdcat',"
      + " N'TABLE', N'customers'",
    "EXEC sp_addextendedproperty N'MS_Description', N'full name', N'SCHEMA', N'mypdcat',"
      + " N'TABLE', N'customers', N'COLUMN', N'name'",
    "EXEC sp_addextendedproperty N'MS_Description', N'memo one', N'SCHEMA', N'mypdcat',"
      + " N'TABLE', N'memo'",
    "EXEC sp_addextendedproperty N'MS_Description', N'memo two', N'SCHEMA', N'mypdcat_two',"
      + " N'TABLE', N'memo'",
    'CREATE VIEW mypdcat.customer_names AS SELECT id, name FROM mypdcat.customers',
    'CREATE PROCEDURE mypdcat.close_month @p_from date, @p_total decimal(10,2) OUTPUT'
      + ' AS BEGIN SET @p_total = 1 END',
    'CREATE PROCEDURE mypdcat.hidden_proc WITH ENCRYPTION AS SELECT 1',
    'CREATE FUNCTION mypdcat.add_one (@a int) RETURNS int AS BEGIN RETURN @a + 1 END',
    'CREATE FUNCTION mypdcat.rows_of (@n int) RETURNS TABLE AS RETURN (SELECT @n AS i)',
    'CREATE SEQUENCE mypdcat.free_seq AS int START WITH 5 INCREMENT BY 2',
    'CREATE SYNONYM mypdcat.cust_syn FOR mypdcat.customers',
    'CREATE TRIGGER mypdcat.customers_ins ON mypdcat.customers AFTER INSERT AS BEGIN SET NOCOUNT ON END',
  ],
  down: [
    'DROP TRIGGER IF EXISTS mypdcat.customers_ins',
    'DROP SYNONYM IF EXISTS mypdcat.cust_syn',
    'DROP SEQUENCE IF EXISTS mypdcat.free_seq',
    'DROP FUNCTION IF EXISTS mypdcat.rows_of',
    'DROP FUNCTION IF EXISTS mypdcat.add_one',
    'DROP PROCEDURE IF EXISTS mypdcat.hidden_proc',
    'DROP PROCEDURE IF EXISTS mypdcat.close_month',
    'DROP VIEW IF EXISTS mypdcat.customer_names',
    'DROP TABLE IF EXISTS mypdcat_two.memo',
    'DROP TABLE IF EXISTS mypdcat.memo',
    'DROP TABLE IF EXISTS mypdcat.[order]',
    'DROP TABLE IF EXISTS mypdcat.[a.b]',
    'DROP TABLE IF EXISTS mypdcat.Orders',
    'DROP TABLE IF EXISTS mypdcat.customers',
    'DROP SCHEMA IF EXISTS mypdcat_two',
    'DROP SCHEMA IF EXISTS mypdcat',
  ],
};

// MySQL has no schema level: the fixtures are a database of their own, which the test connects
// to (the URL of the container names tdtest)
const mysql = {
  database: 'mypdcat_m',
  up: [
    'CREATE DATABASE mypdcat_m',
    'CREATE TABLE mypdcat_m.customers (id int NOT NULL PRIMARY KEY,'
      + " name varchar(40) NOT NULL COMMENT 'full name', note text, price decimal(10,2),"
      + " code char(12)) COMMENT = 'the customers'",
    'CREATE TABLE mypdcat_m.Orders (order_id int AUTO_INCREMENT PRIMARY KEY, customer_id int NOT NULL,'
      + ' total decimal(10,2), KEY orders_total_idx (total),'
      + ' UNIQUE KEY orders_cust_idx (customer_id, order_id),'
      + ' CONSTRAINT fk_orders_customer FOREIGN KEY (customer_id) REFERENCES mypdcat_m.customers (id))',
    'CREATE TABLE mypdcat_m.`a.b` (x int NOT NULL, y int NOT NULL, PRIMARY KEY (x, y))',
    'CREATE TABLE mypdcat_m.`order` (id int)',
    'CREATE VIEW mypdcat_m.customer_names AS SELECT id, name FROM mypdcat_m.customers',
    'CREATE PROCEDURE mypdcat_m.close_month (IN p_from date, INOUT p_total decimal(10,2))'
      + " COMMENT 'closes it' BEGIN SET p_total = p_total + 1; END",
    'CREATE FUNCTION mypdcat_m.add_one (a int) RETURNS int DETERMINISTIC RETURN a + 1',
    // a procedure and a function of one name: their parameters must not mix
    'CREATE PROCEDURE mypdcat_m.twin (IN only_in int) BEGIN SELECT only_in; END',
    'CREATE FUNCTION mypdcat_m.twin (f1 int, f2 int) RETURNS int DETERMINISTIC RETURN f1 + f2',
    'CREATE TRIGGER mypdcat_m.customers_ins BEFORE INSERT ON mypdcat_m.customers FOR EACH ROW SET NEW.note = \'x\'',
  ],
  down: ['DROP DATABASE IF EXISTS mypdcat_m'],
};

// hstore puts a few dozen functions into the schema: what an extension owns is not listed. It goes
// with the schema (an extension depends on the schema it was created in).
const postgresql = {
  up: [
    'CREATE SCHEMA mypdcat',
    'CREATE EXTENSION hstore WITH SCHEMA mypdcat',
    'CREATE TABLE mypdcat.customers (id integer PRIMARY KEY, name varchar(40) NOT NULL, note text,'
      + ' price numeric(10,2), code char(12))',
    "COMMENT ON TABLE mypdcat.customers IS 'the customers'",
    "COMMENT ON COLUMN mypdcat.customers.name IS 'full name'",
    'CREATE TABLE mypdcat."Orders" (order_id serial PRIMARY KEY,'
      + ' customer_id integer NOT NULL REFERENCES mypdcat.customers (id), total numeric(10,2))',
    'CREATE INDEX orders_total_idx ON mypdcat."Orders" (total)',
    'CREATE UNIQUE INDEX orders_cust_idx ON mypdcat."Orders" (customer_id, order_id)',
    'CREATE TABLE mypdcat."a.b" (x integer NOT NULL, y integer NOT NULL, PRIMARY KEY (x, y))',
    'CREATE TABLE mypdcat."order" (id integer)',
    'CREATE TABLE mypdcat.parted (id integer, d date) PARTITION BY RANGE (d)',
    "CREATE TABLE mypdcat.parted_2024 PARTITION OF mypdcat.parted FOR VALUES FROM ('2024-01-01')"
      + " TO ('2025-01-01')",
    'CREATE VIEW mypdcat.customer_names AS SELECT id, name FROM mypdcat.customers',
    'CREATE MATERIALIZED VIEW mypdcat.customer_counts AS SELECT count(*) AS n FROM mypdcat.customers',
    "CREATE FUNCTION mypdcat.add (a integer, b integer) RETURNS integer LANGUAGE sql AS 'SELECT a + b'",
    "CREATE FUNCTION mypdcat.add (a numeric, b numeric) RETURNS numeric LANGUAGE sql AS 'SELECT a + b'",
    'CREATE FUNCTION mypdcat.split_total (IN amount numeric, OUT whole integer, OUT frac numeric)'
      + " LANGUAGE sql AS 'SELECT trunc(amount)::integer, amount - trunc(amount)'",
    'CREATE FUNCTION mypdcat.rows_of (n integer) RETURNS TABLE (i integer) LANGUAGE sql'
      + " AS 'SELECT generate_series(1, n)'",
    "CREATE FUNCTION mypdcat.stamp () RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NEW; END'",
    'CREATE PROCEDURE mypdcat.close_month (p_from date, INOUT p_total numeric) LANGUAGE plpgsql'
      + " AS 'BEGIN p_total := p_total + 1; END'",
    'CREATE SEQUENCE mypdcat.free_seq START WITH 5 INCREMENT BY 2',
    'CREATE TRIGGER customers_ins BEFORE INSERT ON mypdcat.customers FOR EACH ROW'
      + ' EXECUTE FUNCTION mypdcat.stamp()',
  ],
  down: ['DROP SCHEMA IF EXISTS mypdcat CASCADE'],
};

// Oracle names are the user's own: the prefix is on the names. A table dropped without PURGE
// goes to the recycle bin and keeps its trigger there under a BIN$ name.
const plsql = body => `BEGIN ${body}; EXCEPTION WHEN OTHERS THEN NULL; END;`;
const oracle = {
  up: [
    'CREATE TABLE mypdcat_customers (id NUMBER(10) NOT NULL PRIMARY KEY, name VARCHAR2(40) NOT NULL,'
      + ' note CLOB, price NUMBER(10,2), code CHAR(12))',
    "COMMENT ON TABLE mypdcat_customers IS 'the customers'",
    "COMMENT ON COLUMN mypdcat_customers.name IS 'full name'",
    'CREATE TABLE "mypdcat_Orders" (order_id NUMBER(10) GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,'
      + ' customer_id NUMBER(10) NOT NULL REFERENCES mypdcat_customers (id), total NUMBER(10,2))',
    'CREATE INDEX mypdcat_orders_total_idx ON "mypdcat_Orders" (total)',
    'CREATE UNIQUE INDEX mypdcat_orders_cust_idx ON "mypdcat_Orders" (customer_id, order_id)',
    'CREATE TABLE "mypdcat.a.b" (x NUMBER(10) NOT NULL, y NUMBER(10) NOT NULL, PRIMARY KEY (x, y))',
    'CREATE VIEW mypdcat_customer_names AS SELECT id, name FROM mypdcat_customers',
    'CREATE MATERIALIZED VIEW mypdcat_mv AS SELECT id FROM mypdcat_customers',
    'CREATE PROCEDURE mypdcat_close_month (p_from IN DATE, p_total IN OUT NUMBER) AS'
      + ' BEGIN p_total := p_total + 1; END;',
    'CREATE FUNCTION mypdcat_add_one (a IN NUMBER) RETURN NUMBER AS BEGIN RETURN a + 1; END;',
    'CREATE SEQUENCE mypdcat_free_seq START WITH 5 INCREMENT BY 2',
    'CREATE SYNONYM mypdcat_syn FOR mypdcat_customers',
    'CREATE OR REPLACE TRIGGER mypdcat_cust_trg BEFORE INSERT ON mypdcat_customers FOR EACH ROW'
      + ' BEGIN NULL; END;',
    'CREATE TABLE mypdcat_gone (id NUMBER(10))',
    'CREATE OR REPLACE TRIGGER mypdcat_gone_trg BEFORE INSERT ON mypdcat_gone FOR EACH ROW'
      + ' BEGIN NULL; END;',
    'DROP TABLE mypdcat_gone',
  ],
  down: [
    plsql("EXECUTE IMMEDIATE 'DROP TRIGGER mypdcat_gone_trg'"),
    plsql("EXECUTE IMMEDIATE 'DROP TRIGGER mypdcat_cust_trg'"),
    plsql("EXECUTE IMMEDIATE 'DROP SYNONYM mypdcat_syn'"),
    plsql("EXECUTE IMMEDIATE 'DROP SEQUENCE mypdcat_free_seq'"),
    plsql("EXECUTE IMMEDIATE 'DROP FUNCTION mypdcat_add_one'"),
    plsql("EXECUTE IMMEDIATE 'DROP PROCEDURE mypdcat_close_month'"),
    plsql("EXECUTE IMMEDIATE 'DROP MATERIALIZED VIEW mypdcat_mv'"),
    plsql("EXECUTE IMMEDIATE 'DROP VIEW mypdcat_customer_names'"),
    plsql("EXECUTE IMMEDIATE 'DROP TABLE \"mypdcat.a.b\" CASCADE CONSTRAINTS PURGE'"),
    plsql("EXECUTE IMMEDIATE 'DROP TABLE \"mypdcat_Orders\" CASCADE CONSTRAINTS PURGE'"),
    plsql("EXECUTE IMMEDIATE 'DROP TABLE mypdcat_gone CASCADE CONSTRAINTS PURGE'"),
    plsql("EXECUTE IMMEDIATE 'DROP TABLE mypdcat_customers CASCADE CONSTRAINTS PURGE'"),
    // what the recycle bin kept of the dropped table, and nothing of anyone else's
    plsql("EXECUTE IMMEDIATE 'PURGE TABLE mypdcat_gone'"),
  ],
};

export const FIXTURES = {
  mssql, mysql, postgresql, oracle,
};
