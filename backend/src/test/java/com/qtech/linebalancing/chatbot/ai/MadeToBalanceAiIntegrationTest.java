package com.qtech.linebalancing.chatbot.ai;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.qtech.linebalancing.chatbot.dto.ChatContextDto;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.util.ReflectionTestUtils;

import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Made2Balance AI: the read-only query tool under the m2b_ai_reader role (V82), and the Claude tool loop end to end
 * against a local stub of the Messages API (no real API key or network needed). Not @Transactional on purpose:
 * the tool must open its own read-only transaction.
 */
@SpringBootTest
class MadeToBalanceAiIntegrationTest {

    @Autowired private AiSqlTool sqlTool;
    @Autowired private ObjectMapper objectMapper;

    @Test
    void queriesRunReadOnlyUnderTheRestrictedRole() {
        assertThat(sqlTool.isAvailable()).isTrue();

        AiSqlTool.QueryResult ok = sqlTool.run("select count(*) as n from sewing_lines;");
        assertThat(ok.error()).isFalse();
        assertThat(ok.text()).startsWith("n\n");

        // Tables and columns the role was not granted
        assertThat(sqlTool.run("select email, password_hash from app_users").text()).containsIgnoringCase("permission denied");
        assertThat(sqlTool.run("select age from operators").text()).containsIgnoringCase("permission denied");
        assertThat(sqlTool.run("select * from chat_messages").text()).containsIgnoringCase("permission denied");
        assertThat(sqlTool.run("select name, employee_id from operators limit 1").error()).isFalse();

        // Writes, data-modifying CTEs and several statements are refused
        assertThat(sqlTool.run("delete from styles").error()).isTrue();
        assertThat(sqlTool.run("update styles set style_no = 'x'").error()).isTrue();
        AiSqlTool.QueryResult cte = sqlTool.run("with d as (delete from styles returning id) select count(*) from d");
        assertThat(cte.error()).isTrue();
        assertThat(sqlTool.run("select 1; drop table styles").error()).isTrue();
        assertThat(sqlTool.run("select pg_sleep(20)").text()).containsIgnoringCase("cancel");

        String schema = sqlTool.schemaDescription();
        assertThat(schema).contains("- sewing_lines:").contains("- production_plan_entries:");
        assertThat(schema).doesNotContain("app_users").doesNotContain("password").doesNotContain("chat_messages");
        assertThat(schema).doesNotContain("age int");
    }

    @Test
    void claudeLoopRunsTheToolAndReturnsTheFinalAnswer() throws Exception {
        List<JsonNode> requests = new ArrayList<>();
        AtomicInteger calls = new AtomicInteger();
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/v1/messages", exchange -> {
            JsonNode body = objectMapper.readTree(exchange.getRequestBody());
            synchronized (requests) { requests.add(body); }
            String response = calls.getAndIncrement() == 0
                    ? """
                      {"id":"msg_1","type":"message","role":"assistant","model":"claude-opus-5-5",
                       "content":[{"type":"tool_use","id":"toolu_1","name":"run_sql","input":{"query":"select count(*) as lines from sewing_lines"}}],
                       "stop_reason":"tool_use","stop_sequence":null,"usage":{"input_tokens":100,"output_tokens":20}}"""
                    : """
                      {"id":"msg_2","type":"message","role":"assistant","model":"claude-opus-5-5",
                       "content":[{"type":"text","text":"You have **5** sewing lines."}],
                       "stop_reason":"end_turn","stop_sequence":null,"usage":{"input_tokens":150,"output_tokens":12}}""";
            byte[] bytes = response.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, bytes.length);
            try (OutputStream os = exchange.getResponseBody()) { os.write(bytes); }
        });
        server.start();
        try {
            ClaudeAssistant assistant = new ClaudeAssistant(sqlTool);
            ReflectionTestUtils.setField(assistant, "apiKey", "test-key");
            ReflectionTestUtils.setField(assistant, "model", "claude-opus-5-5");
            ReflectionTestUtils.setField(assistant, "effort", "medium");
            ReflectionTestUtils.setField(assistant, "baseUrl", "http://127.0.0.1:" + server.getAddress().getPort());
            ReflectionTestUtils.invokeMethod(assistant, "loadGuide");
            assertThat(assistant.isEnabled()).isTrue();

            ChatContextDto ctx = ChatContextDto.builder().page("/monthly-planning").lineCode("LINE-01").build();
            List<ClaudeAssistant.Turn> history = List.of(
                    new ClaudeAssistant.Turn(true, "hi"),
                    new ClaudeAssistant.Turn(false, "Hello! How can I help?\n\n*Source: Operators · as of 10:00*"));
            Optional<ClaudeAssistant.Reply> reply = assistant.answer("How many lines do we have?", history, ctx, "Mahesh Babu", "Industrial Engineer (IE)");

            assertThat(reply).isPresent();
            assertThat(reply.get().text()).isEqualTo("You have **5** sewing lines.");
            assertThat(reply.get().queries()).isEqualTo(1);
            assertThat(requests).hasSize(2);

            JsonNode first = requests.get(0);
            assertThat(first.path("model").asText()).isEqualTo("claude-opus-5-5");
            assertThat(first.path("tools").get(0).path("name").asText()).isEqualTo("run_sql");
            assertThat(first.path("system").get(0).path("text").asText()).contains("Made2Balance AI").contains("- sewing_lines:");
            assertThat(first.path("system").get(0).path("cache_control").path("type").asText()).isEqualTo("ephemeral");
            assertThat(first.path("output_config").path("effort").asText()).isEqualTo("medium");
            JsonNode msgs = first.path("messages");
            assertThat(msgs.size()).isEqualTo(3); // hi / hello / the question
            assertThat(msgs.get(1).toString()).doesNotContain("*Source:");
            assertThat(msgs.get(2).toString()).contains("role Industrial Engineer").contains("open page /monthly-planning")
                    .contains("How many lines do we have?");

            // Second request carries the assistant's tool call and the query rows as the tool result
            String second = requests.get(1).path("messages").toString();
            assertThat(second).contains("toolu_1").contains("tool_result").contains("lines\\n");
        } finally {
            server.stop(0);
        }
    }

    @Test
    void assistantIsOffWithoutAKey() {
        ClaudeAssistant assistant = new ClaudeAssistant(sqlTool);
        ReflectionTestUtils.setField(assistant, "apiKey", "");
        ReflectionTestUtils.invokeMethod(assistant, "loadGuide");
        assertThat(assistant.isEnabled()).isFalse();
        assertThat(assistant.answer("anything", List.of(), null, null, null)).isEmpty();
    }
}
