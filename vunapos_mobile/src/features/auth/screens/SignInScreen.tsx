import { useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Redirect, useRouter } from "expo-router";
import { Button, HelperText, Text, TextInput } from "react-native-paper";

import { BrandMark } from "@/components/brand/BrandMark";
import { FadeIn } from "@/components/layout/FadeIn";
import { KeyboardAwareFormScroll } from "@/components/layout/KeyboardAwareFormScroll";
import { Screen } from "@/components/layout/Screen";
import { useAppSession } from "@/features/auth/AppSessionProvider";
import { useAppearance } from "@/theme/AppearanceProvider";
import { signInColors } from "@/theme/signIn";
import { typography } from "@/theme/tokens";

export function SignInScreen() {
  const { appearance, palette } = useAppearance();
  const accent = signInColors[appearance];
  const passwordInput = useRef<{ focus: () => void } | null>(null);
  const submitting = useRef(false);
  const router = useRouter();
  const { authState, companyUrl, signIn } = useAppSession();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [attemptedSubmit, setAttemptedSubmit] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const emailHasError = attemptedSubmit && email.trim().length === 0;
  const passwordHasError = attemptedSubmit && password.length === 0;

  async function handleSubmit() {
    if (submitting.current) return;
    setAttemptedSubmit(true);
    setSubmitError(null);

    if (!email.trim() || !password) {
      return;
    }

    submitting.current = true;
    setIsSubmitting(true);
    try {
      const result = await signIn(email, password);
      if (result.ok) {
        router.replace("/(app)");
      } else if ("requiresPasswordReset" in result) {
        router.replace("/(auth)/reset-password");
      } else {
        setSubmitError(result.message);
      }
    } finally {
      submitting.current = false;
      setIsSubmitting(false);
    }
  }

  if (!companyUrl) {
    return <Redirect href="/(auth)/company-url" />;
  }

  return (
    <Screen>
      <KeyboardAwareFormScroll
        contentContainerStyle={styles.content}
        keyboardDismissMode="on-drag"
        style={styles.keyboardView}
      >
        <View style={styles.main}>
          <View style={styles.form}>
            <FadeIn style={styles.introduction}>
              <BrandMark />
              <View style={styles.heading}>
                <Text
                accessibilityRole="header"
                  variant="headlineMedium"
                  style={[styles.title, { color: palette.onSurface }]}
                >
                  Sign in
                </Text>
                <Text
                  variant="bodyMedium"
                  style={[styles.subtitle, { color: palette.onSurfaceMuted }]}
                >
                  Continue to VunaPOS.
                </Text>
              </View>
            </FadeIn>

            <FadeIn delay={70} style={[styles.formBody]}>
              {authState === "sessionExpired" ? (
                <View
                  style={[
                    styles.expiredSessionNotice,
                    {
                      backgroundColor: palette.errorSurface,
                      borderColor: palette.error,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.expiredSessionText,
                      { color: palette.onError },
                    ]}
                  >
                    Your session has expired. Sign in again to continue.
                  </Text>
                </View>
              ) : null}

              <View style={styles.fields}>
                <View style={styles.field}>
                  <Text style={[styles.label, { color: palette.onSurface }]}>
                    Email, phone, or username
                  </Text>
                  <TextInput
                    accessibilityLabel="Email, phone, or username"
                    activeOutlineColor={accent.primary}
                    autoCapitalize="none"
                    autoComplete="username"
                    autoCorrect={false}
                    error={emailHasError}
                    editable={!isSubmitting}
                    mode="outlined"
                    onChangeText={setEmail}
                    onSubmitEditing={() => passwordInput.current?.focus()}
                    outlineColor={palette.border}
                    outlineStyle={styles.inputOutline}
                    placeholder="Enter your sign-in ID"
                    returnKeyType="next"
                    style={[styles.input, { backgroundColor: palette.surface }]}
                    submitBehavior="submit"
                    value={email}
                  />
                  {emailHasError ? (
                    <HelperText type="error" visible>
                      Enter your sign-in ID.
                    </HelperText>
                  ) : null}
                </View>

                <View style={styles.field}>
                  <Text style={[styles.label, { color: palette.onSurface }]}>
                    Password
                  </Text>
                  <TextInput
                    ref={(input: { focus: () => void } | null) => {
                      passwordInput.current = input;
                    }}
                    accessibilityLabel="Password"
                    activeOutlineColor={accent.primary}
                    autoCapitalize="none"
                    autoComplete="current-password"
                    autoCorrect={false}
                    editable={!isSubmitting}
                    error={passwordHasError}
                    mode="outlined"
                    onChangeText={setPassword}
                    onSubmitEditing={() => void handleSubmit()}
                    outlineColor={palette.border}
                    outlineStyle={styles.inputOutline}
                    placeholder="Enter your password"
                    returnKeyType="done"
                    right={
                      <TextInput.Icon
                        accessibilityLabel={
                          passwordVisible ? "Hide password" : "Show password"
                        }
                        icon={
                          passwordVisible ? "eye-off-outline" : "eye-outline"
                        }
                        onPress={() =>
                          setPasswordVisible((visible) => !visible)
                        }
                      />
                    }
                    secureTextEntry={!passwordVisible}
                    style={[styles.input, { backgroundColor: palette.surface }]}
                    value={password}
                  />
                  {passwordHasError ? (
                    <HelperText type="error" visible>
                      Enter your password.
                    </HelperText>
                  ) : null}
                </View>
              </View>

              {submitError ? (
                <HelperText type="error" visible>
                  {submitError}
                </HelperText>
              ) : null}

              <Button
                buttonColor={accent.primary}
                contentStyle={styles.submitContent}
              labelStyle={styles.submitLabel}
                disabled={isSubmitting}
                loading={isSubmitting}
                mode="contained"
                onPress={() => void handleSubmit()}
                style={styles.submitButton}
                textColor={accent.foreground}
              >
                {isSubmitting ? "Signing in…" : "Sign in"}
              </Button>
              <Button
                disabled={isSubmitting}
                contentStyle={styles.secondaryContent}
                mode="text"
                onPress={() => router.push("/(auth)/forgot-password")}
                style={styles.forgotPasswordButton}
                textColor={palette.onSurfaceMuted}
              >
                Forgot password?
              </Button>
            </FadeIn>
          </View>
        </View>
        <View style={styles.footer}>
          <Button
            contentStyle={styles.secondaryContent}
            disabled={isSubmitting}
            mode="text"
            onPress={() => router.push("/(auth)/company-url")}
            style={styles.changeCompanyButton}
            textColor={palette.onSurfaceMuted}
          >
            Change company URL
          </Button>
        </View>
      </KeyboardAwareFormScroll>
    </Screen>
  );
}

const styles = StyleSheet.create({
  keyboardView: { flex: 1 },
  content: { flexGrow: 1, paddingHorizontal: 24, paddingVertical: 24 },
  main: { flexGrow: 1, justifyContent: "center", paddingVertical: 24 },
  form: { alignSelf: "center", gap: 32, maxWidth: 440, width: "100%" },
  introduction: { gap: 24 },
  heading: { gap: 8 },
  title: {
    fontFamily: typography.fontFamily.semibold,
    fontSize: 28,
    lineHeight: 36,
  },
  subtitle: {
    fontFamily: typography.fontFamily.regular,
    fontSize: 16,
    lineHeight: 24,
  },
  formBody: { gap: 24 },
  expiredSessionNotice: { borderRadius: 8, borderWidth: 1, padding: 12 },
  expiredSessionText: {
    fontFamily: typography.fontFamily.regular,
    fontSize: 14,
    lineHeight: 20,
  },
  fields: { gap: 20 },
  field: { gap: 8 },
  label: {
    fontFamily: typography.fontFamily.medium,
    fontSize: 14,
    lineHeight: 20,
  },
  input: { fontSize: 16, minHeight: 56 },
  inputOutline: { borderRadius: 8 },
  submitButton: { borderRadius: 8 },
  submitContent: { minHeight: 52 },
  submitLabel: { fontFamily: typography.fontFamily.semibold, fontSize: 16 },
  secondaryContent: { minHeight: 48 },
  changeCompanyButton: { alignSelf: "center" },
  forgotPasswordButton: { alignSelf: "center", marginTop: -20 },
  footer: { alignItems: "center", paddingTop: 16 },
});
