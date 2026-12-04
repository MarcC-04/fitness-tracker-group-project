import React, { useState } from "react";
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

type Message = {
  id: string;
  role: "user" | "model";
  text: string;
};

// Android emulator: http://10.0.2.2:808/api/chat
// Physical phone on same Wi-Fi: http://<YOUR_COMPUTER_LAN_IP>:808/api/chat
const API_URL = "http://localhost:3000/api/chat";

export default function AiCoachScreen() {
  const [messages, setMessages] = useState<Message[]>([
    {
      id: "welcome",
      role: "model",
      text: "Hey! I'm Greg the dedicated GetFitGetRich AI Support ChatBot. I'm here to guide you on your fitness journey, answer your questions, and provide personalized advice. Whether you're looking for workout tips, nutrition guidance, or just some motivation, I'm here to help. Let's get started! What would you like to know or discuss today?",
    },
  ]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);

  // Swap in real state/storage values once the basic connection works
  const fitnessContext = {
    goal: "General fitness",
    weeklyTargetSessions: 4,
    completedThisWeek: 2,
  };

  const handleSend = async () => {
    const trimmed = input.trim();
    if (!trimmed || loading) return;

    const userMessage: Message = {
      id: `${Date.now()}-u`,
      role: "user",
      text: trimmed,
    };

    const nextMessages = [...messages, userMessage];
    setMessages(nextMessages);
    setInput("");
    setLoading(true);

    try {
      const historyPayload = nextMessages.slice(-10).map(({ role, text }) => ({
        role,
        text,
      }));

      const response = await fetch(API_URL, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    message: trimmed, // added
    messages: historyPayload,
    fitnessContext,
  }),
});
      const data = await response.json();
      if (!response.ok || !data.reply) {
        throw new Error(data.error || "Request failed");
      }

      setMessages((prev) => [
        ...prev,
        { id: `${Date.now()}-m`, role: "model", text: data.reply },
      ]);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: `${Date.now()}-e`,
          role: "model",
          text: "Could not reach the coach. Check your backend connection and try again.",
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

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
          onChangeText={setInput}
          placeholder="Ask about workouts or meals..."
          placeholderTextColor="#888"
          returnKeyType="send"
          onSubmitEditing={handleSend}
        />
        <TouchableOpacity
          style={styles.sendBtn}
          onPress={handleSend}
          disabled={loading}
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