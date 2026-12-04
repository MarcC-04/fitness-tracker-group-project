import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { colors } from "../constants/theme";
import { useAuthenticatedSession } from "../hooks/useAuthenticatedSession";
import SessionStatus from "../components/SessionStatus";
import { getSessionGeneration } from "../lib/session";
import { CoachMessage, CoachRequestError, sendCoachMessage } from "../lib/coach";

type Message = CoachMessage & { id: string; error?: boolean };
const WELCOME: Message = {
  id: "welcome", role: "model",
  text: "Hey! I'm Greg the dedicated GetFitGetRich AI Support ChatBot. I'm here to guide you on your fitness journey, answer your questions, and provide personalized advice. Whether you're looking for workout tips, nutrition guidance, or just some motivation, I'm here to help. Let's get started! What would you like to know or discuss today?",
};
const emptyChat = (owner: string) => ({ owner, messages: [WELCOME], input: "", loading: false });

export default function AiCoachScreen() {
  const { session, checking, sessionError, retrySession, loggingOut } = useAuthenticatedSession();
  const owner = session ? `${getSessionGeneration()}:${session.user.id}:${session.access_token}` : "";
  const currentOwner = useRef(owner);
  const request = useRef<AbortController | null>(null);
  const sequence = useRef(0);
  const [chat, setChat] = useState(emptyChat(""));
  const { messages, input, loading } = chat.owner === owner ? chat : emptyChat(owner);
  useEffect(() => {
    currentOwner.current = owner;
    return () => { request.current?.abort(); request.current = null; };
  }, [owner]);

  const handleSend = async () => {
    const trimmed = input.trim();
    if (!trimmed || loading || request.current || checking || !session || loggingOut) return;
    const controller = new AbortController(); request.current = controller;
    const nextMessages: Message[] = [...messages, { id: `${Date.now()}-${++sequence.current}-u`, role: "user", text: trimmed }];
    setChat({ owner, messages: nextMessages, input: "", loading: true });
    try {
      // Keep local welcome/error bubbles out of Gemini's conversation history.
      const history: CoachMessage[] = [];
      for (const { role, text } of nextMessages.filter(message => message.id !== "welcome" && !message.error).slice(-10)) {
        if (!history.length && role === "model") continue;
        const last = history.at(-1);
        if (last?.role === role) last.text = last.text.length + text.length + 1 <= 4000 ? `${last.text}\n${text}` : text;
        else history.push({ role, text });
      }
      const reply = await sendCoachMessage(history, session.access_token, controller.signal);
      if (controller.signal.aborted || currentOwner.current !== owner) return;
      const message: Message = { id: `${Date.now()}-${++sequence.current}-m`, role: "model", text: reply };
      setChat(current => current.owner === owner ? { ...current, messages: [...current.messages, message] } : current);
    } catch (error) {
      if (controller.signal.aborted || currentOwner.current !== owner) return;
      if (error instanceof CoachRequestError && error.status === 401) retrySession();
      const message: Message = { id: `${Date.now()}-${++sequence.current}-e`, role: "model", error: true,
        text: error instanceof CoachRequestError ? error.message : "The coach request could not be completed. Please try again." };
      setChat(current => current.owner === owner ? { ...current, messages: [...current.messages, message] } : current);
    } finally {
      if (request.current === controller) request.current = null;
      setChat(current => current.owner === owner ? { ...current, loading: false } : current);
    }
  };

  if (checking || !session) return <SessionStatus error={sessionError} onRetry={retrySession} />;

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <FlatList
       style={styles.messageList}
        data={messages}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.list}
        renderItem={({ item }) => (
          <View
            style={[
              styles.bubble,
              item.role === "user" ? styles.userBubble : styles.botBubble,
            ]}
          >
            <Text style={styles.text}>{item.text}</Text>
          </View>
        )}
      />

      {loading && <ActivityIndicator style={styles.loader} color={colors.text} />}

      <View style={styles.inputRow}>
        <TextInput
          style={styles.input}
          value={input}
          onChangeText={value => setChat(current => ({ ...(current.owner === owner ? current : emptyChat(owner)), input: value }))}
          accessibilityLabel="Message to coach"
          editable={!loggingOut}
          maxLength={4000}
          placeholder="Ask about workouts or meals..."
          placeholderTextColor="#888"
          returnKeyType="send"
          onSubmitEditing={handleSend}
        />
        <TouchableOpacity
          style={styles.sendBtn}
          onPress={handleSend}
          accessibilityRole="button"
          accessibilityLabel="Send message"
          disabled={loading || loggingOut}
        >
          <Text style={styles.sendText}>Send</Text>
        </TouchableOpacity>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  messageList: { flex: 1, minHeight: 0 },
  list: { padding: 16, gap: 10 },
  bubble: { maxWidth: "82%", padding: 12, borderRadius: 14 },
  userBubble: { alignSelf: "flex-end", backgroundColor: "#2563eb" },
  botBubble: { alignSelf: "flex-start", backgroundColor: colors.surface },
  text: { color: colors.text, fontSize: 15, lineHeight: 21 },
  loader: { marginBottom: 8 },
  inputRow: {
    flexDirection: "row",
    padding: 10,
    gap: 8,
    backgroundColor: colors.surface,
  },
  input: {
    flex: 1,
    backgroundColor: colors.background,
    color: colors.text,
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  sendBtn: {
    backgroundColor: "#2563eb",
    borderRadius: 18,
    justifyContent: "center",
    paddingHorizontal: 16,
  },
  sendText: { color: "#fff", fontWeight: "600" },
});