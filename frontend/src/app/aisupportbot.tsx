import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  Text, 
  TextInput, 
  useWindowDimensions,
  View,
} from "react-native";
import { colors, radii, spacing, surfaces, typography } from "../constants/theme";
import Button from "../components/Button";
import IconBadge from "../components/IconBadge";
import { useAuthenticatedSession } from "../hooks/useAuthenticatedSession";
import SessionStatus from "../components/SessionStatus";
import { getSessionGeneration } from "../lib/session";
import { CoachMessage, CoachRequestError, sendCoachMessage } from "../lib/coach";

type Message = CoachMessage & { id: string; error?: boolean };
const WELCOME: Message = {
  id: "welcome", role: "model",
  text: "Hi, I'm Greg, your GetFitGetRich fitness coach. Ask me about workouts, nutrition or recovery.",
};
const emptyChat = (owner: string) => ({ owner, messages: [WELCOME], input: "", loading: false });

export default function AiCoachScreen() {
  const { width } = useWindowDimensions();
  const thread = useRef<FlatList<Message>>(null);
  const [composerFocused, setComposerFocused] = useState(false);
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

  function scrollToLatest() {
    // Use the scroll view's actual extent when available; variable-height chat
    // bubbles can make FlatList's estimated final-item offset too short.
    const nativeScroll = thread.current?.getNativeScrollRef();
    if (nativeScroll && 'scrollToEnd' in nativeScroll && typeof nativeScroll.scrollToEnd === 'function') {
      nativeScroll.scrollToEnd({ animated: false });
    } else {
      thread.current?.scrollToEnd({ animated: false });
    }
  }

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
    <KeyboardAvoidingView style={styles.screen}
      behavior={Platform.OS === "ios" ? "padding" : Platform.OS === "android" ? "height" : undefined} keyboardVerticalOffset={88}>
      <View style={[styles.page, width < 600 && styles.narrow]}>
        <View style={[styles.hero, width < 600 && styles.heroNarrow]}>
          <IconBadge name="chatbubbles-outline" inverse />
          <View style={styles.shrink}><Text accessibilityRole="header" style={[styles.title, width < 600 && styles.mobileTitle]}>AI Fitness Coach</Text>
            <Text style={styles.heroCaption}>Talk with Greg about training, nutrition and recovery.</Text></View>
        </View>
        <View testID="coach-conversation" style={styles.chatCard}>
          <View style={styles.conversationHeading}><Text style={styles.sectionTitle}>Your conversation</Text><Text style={styles.caption}>Ask Greg</Text></View>
          <FlatList ref={thread} style={styles.messageList} data={messages} keyExtractor={item => item.id}
            keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.list, width < 600 && styles.mobileList]}
            onLayout={scrollToLatest}
            onContentSizeChange={scrollToLatest}
            renderItem={({ item }) => <View style={[styles.bubble, width < 600 && styles.mobileBubble,
              item.role === "user" ? styles.userBubble : item.error ? styles.errorBubble : styles.botBubble]}>
              <Text style={[styles.speaker, item.role === "user" ? styles.userSpeaker : item.error ? styles.errorText : styles.botSpeaker]}>{item.role === "user" ? 'You' : item.error ? 'Coach unavailable' : 'Greg'}</Text>
              <Text accessibilityRole={item.error ? 'alert' : undefined} style={[styles.messageText, item.role === "user" && styles.userText, item.error && styles.errorText]}>{item.text}</Text>
            </View>} />
          {loading ? <View accessibilityLiveRegion="polite" style={styles.loading}>
            <ActivityIndicator size="small" color={colors.primary} accessibilityLabel="Waiting for Greg" /><Text style={styles.caption}>Greg is thinking...</Text>
          </View> : null}
          <View style={styles.composer}>
            <Text style={styles.label}>Your question</Text>
            <View style={[styles.composerRow, width < 500 && styles.composerStacked]}>
              <TextInput style={[styles.input, composerFocused && styles.inputFocused]}
                value={input} onChangeText={value => setChat(current => ({ ...(current.owner === owner ? current : emptyChat(owner)), input: value }))}
                onFocus={() => setComposerFocused(true)} onBlur={() => setComposerFocused(false)}
                accessibilityLabel="Message to coach" editable={!loggingOut} maxLength={4000}
                placeholder="Ask about workouts or meals..." placeholderTextColor={colors.muted}
                multiline submitBehavior="submit" returnKeyType="send" onSubmitEditing={handleSend} />
              <Button title={loading ? 'Thinking...' : 'Send'} icon="arrow-up-outline" accessibilityLabel="Send message"
                onPress={handleSend} disabled={loading || loggingOut || !input.trim()} />
            </View>
          </View>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  page: { flex: 1, width: '100%', maxWidth: 1200, alignSelf: 'center', padding: spacing.xxl, gap: spacing.xl, minHeight: 0 },
  narrow: { padding: spacing.lg, gap: spacing.lg },
  hero: { ...surfaces.hero, padding: spacing.xl, flexDirection: 'row', alignItems: 'center', gap: spacing.lg },
  heroNarrow: { padding: spacing.lg },
  shrink: { flex: 1, minWidth: 0, gap: spacing.xs },
  title: { ...typography.title, color: colors.onDark },
  mobileTitle: { fontSize: 26, lineHeight: 34 },
  heroCaption: { ...typography.body, color: colors.onDarkMuted },
  chatCard: { ...surfaces.card, flex: 1, minHeight: 0, padding: 0, gap: 0, overflow: 'hidden' },
  conversationHeading: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: spacing.lg, borderBottomWidth: 1, borderBottomColor: colors.border },
  sectionTitle: { fontSize: 16, fontWeight: '700', color: colors.text },
  caption: { ...typography.caption, color: colors.muted },
  messageList: { flex: 1, minHeight: 0 },
  list: { flexGrow: 1, padding: spacing.xl, gap: spacing.lg },
  mobileList: { padding: spacing.md, gap: spacing.md },
  bubble: { maxWidth: '78%', padding: spacing.lg, borderRadius: radii.card, gap: spacing.sm, borderWidth: 1, minWidth: 0 },
  mobileBubble: { maxWidth: '94%', padding: spacing.md },
  userBubble: { alignSelf: 'flex-end', backgroundColor: colors.primary, borderColor: colors.primary, borderBottomRightRadius: 4 },
  botBubble: { alignSelf: 'flex-start', backgroundColor: colors.surfaceMuted, borderColor: colors.softBorder, borderBottomLeftRadius: 4 },
  errorBubble: { alignSelf: 'flex-start', backgroundColor: colors.errorSurface, borderColor: colors.errorBorder, borderBottomLeftRadius: 4 },
  speaker: { ...typography.caption, fontWeight: '700' },
  userSpeaker: { color: colors.onDark },
  botSpeaker: { color: colors.primary },
  messageText: { fontSize: 15, lineHeight: 23, color: colors.text },
  userText: { color: colors.onDark },
  errorText: { color: colors.error },
  loading: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  composer: { padding: spacing.lg, gap: spacing.sm, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.surface },
  label: { fontSize: 13, fontWeight: '600', color: colors.text },
  composerRow: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.md },
  composerStacked: { flexDirection: 'column', alignItems: 'stretch' },
  input: { flex: 1, minWidth: 0, width: '100%', minHeight: 52, maxHeight: 120, borderWidth: 2, borderColor: colors.border,
    borderRadius: radii.control, padding: spacing.md, fontSize: 16, lineHeight: 23, color: colors.text, backgroundColor: colors.inputSurface, textAlignVertical: 'top' },
  inputFocused: { borderColor: colors.primary },
});
