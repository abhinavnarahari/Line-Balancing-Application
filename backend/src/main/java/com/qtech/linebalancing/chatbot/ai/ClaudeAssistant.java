package com.qtech.linebalancing.chatbot.ai;

import com.anthropic.client.AnthropicClient;
import com.anthropic.client.okhttp.AnthropicOkHttpClient;
import com.anthropic.core.JsonValue;
import com.anthropic.models.beta.AnthropicBeta;
import com.anthropic.models.beta.messages.BetaCacheControlEphemeral;
import com.anthropic.models.beta.messages.BetaContentBlock;
import com.anthropic.models.beta.messages.BetaContentBlockParam;
import com.anthropic.models.beta.messages.BetaMessage;
import com.anthropic.models.beta.messages.BetaOutputConfig;
import com.anthropic.models.beta.messages.BetaStopReason;
import com.anthropic.models.beta.messages.BetaTextBlockParam;
import com.anthropic.models.beta.messages.BetaTool;
import com.anthropic.models.beta.messages.BetaToolResultBlockParam;
import com.anthropic.models.beta.messages.BetaToolUseBlock;
import com.anthropic.models.beta.messages.MessageCreateParams;
import com.qtech.linebalancing.chatbot.dto.ChatContextDto;
import jakarta.annotation.PostConstruct;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Service;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/**
 * Made2Balance AI on Claude. Claude answers in a short tool loop: it may run read-only SQL through {@link AiSqlTool}
 * (restricted database role, read-only transaction) and writes the reply from the rows it gets back, guided by the
 * application guide in {@code resources/ai/made2balance-guide.md}. Enabled when {@code ANTHROPIC_API_KEY} is set;
 * otherwise, or when the API is unavailable, the chat falls back to the built-in rule-based assistant.
 */
@Slf4j
@Service
public class ClaudeAssistant {

    private static final int MAX_TOOL_ROUNDS = 10;
    private static final int MAX_HISTORY_MESSAGES = 12;
    private static final ZoneId FACTORY_ZONE = ZoneId.of("Asia/Kolkata");
    private static final DateTimeFormatter CONTEXT_TIME = DateTimeFormatter.ofPattern("EEEE dd-MMM-yyyy, HH:mm");

    private final AiSqlTool sqlTool;

    @Value("${ai.anthropic.api-key:}")
    private String apiKey;

    @Value("${ai.anthropic.model:claude-opus-5-5}")
    private String model;

    @Value("${ai.anthropic.effort:medium}")
    private String effort;

    /** Optional API base URL (a proxy, or a stub server in tests); empty = Anthropic's API */
    @Value("${ai.anthropic.base-url:}")
    private String baseUrl;

    /**
     * Local development: when no key is set in the environment (e.g. {@code mvn spring-boot:run}, which doesn't read
     * {@code .env}), read just the {@code ANTHROPIC_API_KEY} line from the project's {@code .env}. Nothing else in that
     * file is used. Turned off in tests.
     */
    @Value("${ai.anthropic.dotenv-fallback:true}")
    private boolean dotenvFallback;

    private volatile AnthropicClient client;
    private String guide = "";

    public ClaudeAssistant(AiSqlTool sqlTool) {
        this.sqlTool = sqlTool;
    }

    /** One earlier message of the conversation, as plain text. */
    public record Turn(boolean fromUser, String text) {
    }

    /** The reply and how many queries it took. */
    public record Reply(String text, int queries) {
    }

    @PostConstruct
    void loadGuide() {
        try {
            guide = new String(new ClassPathResource("ai/made2balance-guide.md").getInputStream().readAllBytes(), StandardCharsets.UTF_8);
        } catch (Exception e) {
            log.error("Made2Balance AI guide could not be loaded", e);
        }
        if ((apiKey == null || apiKey.isBlank()) && dotenvFallback) {
            apiKey = keyFromDotenv();
        }
        if (isEnabled()) log.info("Made2Balance AI: Claude enabled (model {}, effort {})", model, effort);
        else log.info("Made2Balance AI: Claude not configured (no ANTHROPIC_API_KEY); using the built-in assistant");
    }

    /** The ANTHROPIC_API_KEY value from ./.env or ../.env, or empty. Never logs the value. */
    private static String keyFromDotenv() {
        for (Path p : List.of(Path.of(".env"), Path.of("..", ".env"))) {
            if (!Files.isRegularFile(p)) continue;
            try {
                for (String line : Files.readAllLines(p, StandardCharsets.UTF_8)) {
                    String l = line.strip();
                    if (l.startsWith("export ")) l = l.substring(7).strip();
                    if (!l.startsWith("ANTHROPIC_API_KEY=")) continue;
                    String v = l.substring("ANTHROPIC_API_KEY=".length()).strip();
                    if (v.length() >= 2 && (v.startsWith("\"") && v.endsWith("\"") || v.startsWith("'") && v.endsWith("'"))) {
                        v = v.substring(1, v.length() - 1).strip();
                    }
                    if (!v.isEmpty()) {
                        log.info("Made2Balance AI: using ANTHROPIC_API_KEY from {}", p.toAbsolutePath().normalize());
                        return v;
                    }
                }
            } catch (Exception e) {
                log.warn("Made2Balance AI: could not read {}: {}", p, e.getMessage());
            }
        }
        return "";
    }

    public boolean isEnabled() {
        return apiKey != null && !apiKey.isBlank() && !apiKey.startsWith("YOUR_") && !guide.isBlank();
    }

    private AnthropicClient client() {
        AnthropicClient c = client;
        if (c == null) {
            synchronized (this) {
                if (client == null) {
                    AnthropicOkHttpClient.Builder b = AnthropicOkHttpClient.builder().apiKey(apiKey.trim())
                            .timeout(Duration.ofSeconds(90)).maxRetries(2);
                    if (baseUrl != null && !baseUrl.isBlank()) b.baseUrl(baseUrl.trim());
                    client = b.build();
                }
                c = client;
            }
        }
        return c;
    }

    /**
     * Answers one question. Empty when Claude can't be reached or gives no usable answer, so the caller can fall back.
     */
    public Optional<Reply> answer(String question, List<Turn> history, ChatContextDto context, String userName, String userRole) {
        if (!isEnabled()) return Optional.empty();
        long started = System.currentTimeMillis();
        boolean canQuery = sqlTool.isAvailable();

        String system = guide + "\n# Database tables you can query (PostgreSQL)\n\n"
                + (canQuery ? sqlTool.schemaDescription()
                : "Data queries are unavailable right now: answer only how-to questions and say that live figures can't be read at the moment.\n");

        MessageCreateParams.Builder params = MessageCreateParams.builder()
                .model(model)
                .maxTokens(16000L)
                .systemOfBetaTextBlockParams(List.of(BetaTextBlockParam.builder().text(system)
                        .cacheControl(BetaCacheControlEphemeral.builder().build()).build()))
                .outputConfig(BetaOutputConfig.builder().effort(BetaOutputConfig.Effort.of(effort)).build())
                .addBeta(AnthropicBeta.SERVER_SIDE_FALLBACK_2026_07_01)
                .fallbacksDefault();
        if (canQuery) params.addTool(runSqlTool());

        addHistory(params, history);
        params.addUserMessage(contextLine(context, userName, userRole) + "\n\n" + question.trim());

        int queries = 0;
        try {
            for (int round = 0; round <= MAX_TOOL_ROUNDS; round++) {
                BetaMessage response = client().beta().messages().create(params.build());
                params.addMessage(response);
                BetaStopReason stop = response.stopReason().orElse(BetaStopReason.END_TURN);

                if (BetaStopReason.REFUSAL.equals(stop)) {
                    return Optional.of(new Reply("I can't help with that request. Ask me about your lines, orders, operators, plans or production.", queries));
                }
                if (BetaStopReason.PAUSE_TURN.equals(stop)) continue;

                List<BetaToolUseBlock> calls = response.content().stream().flatMap(b -> b.toolUse().stream()).toList();
                if (BetaStopReason.TOOL_USE.equals(stop) && !calls.isEmpty()) {
                    List<BetaContentBlockParam> results = new ArrayList<>();
                    for (BetaToolUseBlock call : calls) {
                        AiSqlTool.QueryResult r;
                        if ("run_sql".equals(call.name())) {
                            Object q = call._input().convert(Map.class).get("query");
                            r = sqlTool.run(q == null ? "" : q.toString());
                            queries++;
                        } else {
                            r = new AiSqlTool.QueryResult("Unknown tool " + call.name(), true, 0);
                        }
                        results.add(BetaContentBlockParam.ofToolResult(BetaToolResultBlockParam.builder()
                                .toolUseId(call.id()).content(r.text()).isError(r.error()).build()));
                    }
                    if (round == MAX_TOOL_ROUNDS - 1) {
                        results.add(BetaContentBlockParam.ofText(BetaTextBlockParam.builder()
                                .text("Please answer now with the data you already have.").build()));
                    }
                    params.addUserMessageOfContentBlockParams(results);
                    continue;
                }

                String text = response.content().stream().flatMap(b -> b.text().stream())
                        .map(t -> t.text()).reduce("", (a, b) -> a.isEmpty() ? b : a + "\n\n" + b).strip();
                if (BetaStopReason.MAX_TOKENS.equals(stop) && !text.isEmpty()) text += "\n\n…";
                log.info("Made2Balance AI (Claude) answered in {} ms with {} queries, {} input / {} output tokens, cache read {}",
                        System.currentTimeMillis() - started, queries, response.usage().inputTokens(),
                        response.usage().outputTokens(), response.usage().cacheReadInputTokens().orElse(0L));
                return text.isEmpty() ? Optional.empty() : Optional.of(new Reply(text, queries));
            }
            log.warn("Made2Balance AI (Claude) stopped after {} tool rounds", MAX_TOOL_ROUNDS);
            return Optional.empty();
        } catch (Exception e) {
            log.warn("Made2Balance AI (Claude) unavailable, using the built-in assistant: {}", e.toString());
            return Optional.empty();
        }
    }

    private static BetaTool runSqlTool() {
        return BetaTool.builder()
                .name("run_sql")
                .description("Run one read-only PostgreSQL SELECT (or WITH … SELECT) query on the Made2Balance database and get "
                        + "the rows back as tab-separated text (at most 200 rows). Use it for every question about the factory's "
                        + "data. Only the tables listed in your instructions can be read; writes are refused. Aggregate and "
                        + "filter in SQL; use ILIKE for names and codes.")
                .inputSchema(BetaTool.InputSchema.builder()
                        .properties(BetaTool.InputSchema.Properties.builder()
                                .putAdditionalProperty("query", JsonValue.from(Map.of(
                                        "type", "string",
                                        "description", "A single SELECT or WITH … SELECT statement, without a trailing semicolon.")))
                                .build())
                        .addRequired("query")
                        .build())
                .build();
    }

    /** Earlier turns as alternating user / assistant text, starting with the user (the API requires it). */
    private static void addHistory(MessageCreateParams.Builder params, List<Turn> history) {
        if (history == null || history.isEmpty()) return;
        List<Turn> recent = history.subList(Math.max(0, history.size() - MAX_HISTORY_MESSAGES), history.size());
        List<Turn> merged = new ArrayList<>();
        for (Turn t : recent) {
            String text = stripFooter(t.text());
            if (text.isBlank()) continue;
            if (merged.isEmpty() && !t.fromUser()) continue;
            if (!merged.isEmpty() && merged.get(merged.size() - 1).fromUser() == t.fromUser()) {
                Turn last = merged.remove(merged.size() - 1);
                merged.add(new Turn(t.fromUser(), last.text() + "\n\n" + text));
            } else {
                merged.add(new Turn(t.fromUser(), text));
            }
        }
        // The new question is a user message, so the history must end with an assistant message
        if (!merged.isEmpty() && merged.get(merged.size() - 1).fromUser()) merged.remove(merged.size() - 1);
        for (Turn t : merged) {
            if (t.fromUser()) params.addUserMessage(t.text());
            else params.addAssistantMessage(t.text());
        }
    }

    private static String stripFooter(String text) {
        if (text == null) return "";
        int i = text.lastIndexOf("\n\n*Source:");
        return (i >= 0 ? text.substring(0, i) : text).strip();
    }

    private static String contextLine(ChatContextDto ctx, String userName, String userRole) {
        StringBuilder sb = new StringBuilder("[Context: now ")
                .append(LocalDateTime.now(FACTORY_ZONE).format(CONTEXT_TIME)).append(" (Asia/Kolkata)");
        if (userName != null && !userName.isBlank()) sb.append(" · user ").append(userName);
        if (userRole != null && !userRole.isBlank()) sb.append(" · role ").append(userRole);
        if (ctx != null) {
            if (ctx.getPage() != null && !ctx.getPage().isBlank()) sb.append(" · open page ").append(ctx.getPage());
            if (ctx.getLineCode() != null) sb.append(" · selected line ").append(ctx.getLineCode());
            if (ctx.getOrderCode() != null) sb.append(" · selected order ").append(ctx.getOrderCode());
            if (ctx.getStyleCode() != null) sb.append(" · selected style ").append(ctx.getStyleCode());
        }
        return sb.append(']').toString();
    }
}
