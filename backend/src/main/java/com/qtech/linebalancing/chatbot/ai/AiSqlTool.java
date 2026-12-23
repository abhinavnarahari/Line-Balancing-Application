package com.qtech.linebalancing.chatbot.ai;

import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.sql.ResultSet;
import java.sql.ResultSetMetaData;
import java.util.*;
import java.util.regex.Pattern;

/**
 * The AI assistant's only way to read data: one SELECT at a time, in a read-only transaction, under the
 * {@code m2b_ai_reader} database role (V82), with a statement timeout and a row cap. PostgreSQL itself refuses writes
 * and every table the role was not granted (user accounts, chats, audit logs, ...), so a bad or malicious query can
 * neither change data nor read secrets.
 */
@Slf4j
@Component
public class AiSqlTool {

    static final String ROLE = "m2b_ai_reader";
    private static final int MAX_ROWS = 200;
    private static final int MAX_CELL = 300;
    private static final int MAX_OUTPUT = 40_000;
    private static final Pattern STARTS_LIKE_QUERY = Pattern.compile("^\\s*(select|with)\\b", Pattern.CASE_INSENSITIVE | Pattern.DOTALL);
    private static final long SCHEMA_TTL_MS = 10 * 60 * 1000L;

    private final JdbcTemplate jdbc;
    private final TransactionTemplate readOnlyTx;
    private volatile String schemaCache;
    private volatile long schemaLoadedAt;

    public AiSqlTool(JdbcTemplate jdbc, PlatformTransactionManager transactionManager) {
        this.jdbc = jdbc;
        this.readOnlyTx = new TransactionTemplate(transactionManager);
        this.readOnlyTx.setReadOnly(true);
        this.readOnlyTx.setTimeout(15);
        // Always a fresh read-only transaction of its own, never joined to a caller's transaction
        this.readOnlyTx.setPropagationBehavior(org.springframework.transaction.TransactionDefinition.PROPAGATION_REQUIRES_NEW);
    }

    /** Result of one query, as text for the model. */
    public record QueryResult(String text, boolean error, int rows) {
    }

    /** Whether the reader role exists and this connection may use it (V82 ran with enough privileges). */
    public boolean isAvailable() {
        try {
            Boolean ok = jdbc.queryForObject("SELECT pg_has_role(current_user, ?, 'MEMBER')", Boolean.class, ROLE);
            return Boolean.TRUE.equals(ok);
        } catch (Exception e) {
            return false;
        }
    }

    public QueryResult run(String sql) {
        String query = sql == null ? "" : sql.strip();
        while (query.endsWith(";")) query = query.substring(0, query.length() - 1).strip();
        if (query.isEmpty()) return new QueryResult("Empty query.", true, 0);
        if (!STARTS_LIKE_QUERY.matcher(query).find()) {
            return new QueryResult("Only one SELECT (or WITH … SELECT) query is allowed.", true, 0);
        }
        if (query.contains(";")) return new QueryResult("Send one query at a time (no ';' inside the query).", true, 0);

        final String wrapped = "SELECT * FROM (\n" + query + "\n) AS q LIMIT " + (MAX_ROWS + 1);
        try {
            return readOnlyTx.execute(status -> {
                jdbc.execute("SET LOCAL ROLE " + ROLE);
                jdbc.execute("SET LOCAL statement_timeout = '8s'");
                // Never run a query unless the session really is the read-only role inside a read-only transaction
                String who = jdbc.queryForObject("SELECT current_user", String.class);
                String ro = jdbc.queryForObject("SHOW transaction_read_only", String.class);
                if (!ROLE.equals(who) || !"on".equalsIgnoreCase(ro)) {
                    log.error("AI query refused: running as {} with transaction_read_only={}", who, ro);
                    return new QueryResult("Data queries are unavailable right now.", true, 0);
                }
                return jdbc.query(wrapped, this::format);
            });
        } catch (Exception e) {
            String msg = rootMessage(e);
            log.debug("AI query failed: {} — {}", msg, query);
            return new QueryResult("Query failed: " + msg, true, 0);
        }
    }

    private QueryResult format(ResultSet rs) throws java.sql.SQLException {
        ResultSetMetaData md = rs.getMetaData();
        int cols = md.getColumnCount();
        StringBuilder out = new StringBuilder();
        for (int c = 1; c <= cols; c++) {
            if (c > 1) out.append('\t');
            out.append(md.getColumnLabel(c));
        }
        out.append('\n');
        int rows = 0;
        boolean more = false;
        while (rs.next()) {
            if (rows == MAX_ROWS) {
                more = true;
                break;
            }
            for (int c = 1; c <= cols; c++) {
                if (c > 1) out.append('\t');
                Object v = rs.getObject(c);
                String s = v == null ? "NULL" : v.toString().replace('\t', ' ').replace('\n', ' ');
                out.append(s.length() > MAX_CELL ? s.substring(0, MAX_CELL) + "…" : s);
            }
            out.append('\n');
            rows++;
            if (out.length() > MAX_OUTPUT) {
                more = true;
                break;
            }
        }
        if (rows == 0) out.append("(no rows)\n");
        if (more) out.append("(more rows not shown; refine the query with filters, GROUP BY or LIMIT)\n");
        return new QueryResult(out.toString(), false, rows);
    }

    /** The tables and columns the assistant may read, with their foreign keys, as compact text for its instructions. */
    public String schemaDescription() {
        String cached = schemaCache;
        if (cached != null && System.currentTimeMillis() - schemaLoadedAt < SCHEMA_TTL_MS) return cached;
        try {
            Map<String, List<String>> columns = new TreeMap<>();
            jdbc.query("""
                    SELECT c.table_name, c.column_name, c.data_type
                    FROM information_schema.columns c
                    WHERE c.table_schema = 'public'
                      AND has_column_privilege(?, format('public.%I', c.table_name), c.column_name, 'SELECT')
                    ORDER BY c.table_name, c.ordinal_position""",
                    rs -> {
                        columns.computeIfAbsent(rs.getString(1), k -> new ArrayList<>())
                                .add(rs.getString(2) + " " + shortType(rs.getString(3)));
                    }, ROLE);
            Map<String, List<String>> fks = new HashMap<>();
            jdbc.query("""
                    SELECT kcu.table_name, kcu.column_name, ccu.table_name
                    FROM information_schema.table_constraints tc
                    JOIN information_schema.key_column_usage kcu ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
                    JOIN information_schema.constraint_column_usage ccu ON tc.constraint_name = ccu.constraint_name AND tc.table_schema = ccu.table_schema
                    WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_schema = 'public'""",
                    rs -> {
                        fks.computeIfAbsent(rs.getString(1), k -> new ArrayList<>()).add(rs.getString(2) + "→" + rs.getString(3));
                    });
            StringBuilder sb = new StringBuilder();
            for (Map.Entry<String, List<String>> t : columns.entrySet()) {
                sb.append("- ").append(t.getKey()).append(": ").append(String.join(", ", t.getValue()));
                List<String> refs = fks.getOrDefault(t.getKey(), List.of()).stream()
                        .filter(r -> columns.containsKey(r.substring(r.indexOf('→') + 1))).distinct().sorted().toList();
                if (!refs.isEmpty()) sb.append(" [refs ").append(String.join(", ", refs)).append(']');
                sb.append('\n');
            }
            schemaCache = sb.toString();
            schemaLoadedAt = System.currentTimeMillis();
            return schemaCache;
        } catch (Exception e) {
            log.warn("Could not read the AI schema description: {}", e.getMessage());
            return cached != null ? cached : "";
        }
    }

    private static String shortType(String t) {
        if (t == null) return "";
        return switch (t) {
            case "character varying", "text", "character" -> "text";
            case "timestamp without time zone", "timestamp with time zone" -> "timestamp";
            case "double precision", "real" -> "float";
            case "bigint", "integer", "smallint" -> "int";
            default -> t;
        };
    }

    private static String rootMessage(Throwable e) {
        Throwable t = e;
        while (t.getCause() != null && t.getCause() != t) t = t.getCause();
        String m = t.getMessage() == null ? t.getClass().getSimpleName() : t.getMessage();
        return m.length() > 500 ? m.substring(0, 500) : m;
    }
}
