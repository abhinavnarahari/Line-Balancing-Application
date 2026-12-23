import { api } from "../../lib/api";
import type { ChatMessage, ChatConversation, SendMessageRequest, FeedbackRequest, PromptCategory } from "./types";

export async function sendChatMessage(request: SendMessageRequest): Promise<ChatMessage> {
  // Claude may run several data queries before it answers
  return (await api.post("/chatbot/chat", request, { timeout: 120000 })) as unknown as ChatMessage;
}

export async function getChatConversations(userIdentifier = "default_user"): Promise<ChatConversation[]> {
  const data = (await api.get("/chatbot/conversations", { params: { userIdentifier } })) as unknown as ChatConversation[];
  return data || [];
}

export async function getChatConversationById(id: number): Promise<ChatConversation> {
  return (await api.get(`/chatbot/conversations/${id}`)) as unknown as ChatConversation;
}

export async function deleteChatConversation(id: number): Promise<void> {
  await api.delete(`/chatbot/conversations/${id}`);
}

export async function submitChatFeedback(request: FeedbackRequest): Promise<void> {
  await api.post("/chatbot/feedback", request);
}

/** Starter questions built by the backend from records that exist, so each one gets a real answer. */
export async function getChatSuggestions(): Promise<PromptCategory[]> {
  return ((await api.get("/chatbot/suggestions")) as unknown as PromptCategory[]) || [];
}
