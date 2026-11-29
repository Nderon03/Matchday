import React, { useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { Button, Header, Input, Screen, Text, useToast } from '@/components/ui';
import { supabase } from '@/lib/supabase';
import { finishRecovery } from '@/lib/recovery';
import { passwordSchema } from '@/domain/validation';
import { friendlyAuthError } from '@/features/auth';
import { space } from '@/theme/tokens';
import { AuthForm, loginFields } from '@/features/AuthForm';
import { useAuth } from '@/providers/AuthProvider';

export default function ResetPassword() {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const { session } = useAuth();
  const submit = async () => {
    if (busy) return;
    const parsed = passwordSchema.safeParse(password);
    if (!parsed.success) return setError(parsed.error.issues[0].message);
    if (password !== confirm) return setError('Passwords do not match');
    setBusy(true);
    const { error: e } = await supabase.auth.updateUser({ password });
    setBusy(false);
    if (e) return setError(friendlyAuthError(e));
    finishRecovery();
    toast.success('Password updated');
    router.replace('/');
  };
  return (
    <Screen edges={['top', 'bottom']} maxWidth={480}>
      <Header title="Choose a new password" />
      <AuthForm onSubmit={submit} account={session?.user.email}>
        {(f) => (
          <View style={{ gap: space.lg }}>
            <Input label="New password" value={password} onChangeText={setPassword} secure {...loginFields.newPassword} returnKeyType="next" />
            <Input label="Confirm password" value={confirm} onChangeText={setConfirm} secure {...loginFields.newPassword} returnKeyType="go" onSubmitEditing={f.onLastField} />
            {!!error && <Text tone="danger" variant="small" accessibilityRole="alert">{error}</Text>}
            <Button title="Update password" loading={busy} onPress={f.submit} />
          </View>
        )}
      </AuthForm>
    </Screen>
  );
}
