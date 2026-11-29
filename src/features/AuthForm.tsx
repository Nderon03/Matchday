import React, { createElement, useState } from 'react';
import { Platform } from 'react-native';

/**
 * Login forms that password managers understand. On the website the fields sit in a real <form>:
 * browsers (Chrome, Safari, Firefox, password-manager extensions) watch form submissions to offer
 * "Save password?" and to fill saved logins, and Enter in any field submits it. The button submits
 * the same form, so a sign-in only ever runs once. On the phone the form is invisible and Android's
 * autofill works from each field's hints (see `loginFields`).
 *
 * `children` gets `submit` (for the main button) and `onLastField` (for the last field's keyboard
 * "go" key on the phone; on the web Enter already submits the form).
 */
export function AuthForm({ onSubmit, children, account }: {
  onSubmit: () => void;
  children: (f: { submit: () => void; onLastField: (() => void) | undefined }) => React.ReactNode;
  /** reset password: whose login is being updated, so a manager updates that one instead of saving a new one */
  account?: string | null;
}) {
  const [formEl, setFormEl] = useState<HTMLFormElement | null>(null);
  if (Platform.OS !== 'web') return <>{children({ submit: onSubmit, onLastField: onSubmit })}</>;
  const submit = () => {
    const form = formEl;
    // requestSubmit fires the form's submit event (what password managers listen for)
    if (form && typeof form.requestSubmit === 'function') form.requestSubmit();
    else onSubmit();
  };
  const hidden = { position: 'absolute', width: 1, height: 1, opacity: 0, pointerEvents: 'none', overflow: 'hidden' };
  return createElement(
    'form',
    {
      ref: setFormEl, noValidate: true, method: 'post', action: '#',
      // laid out exactly as if the form weren't there
      style: { display: 'contents' },
      onSubmit: (e: { preventDefault: () => void }) => { e.preventDefault(); onSubmit(); },
    },
    account ? createElement('input', { type: 'email', name: 'username', autoComplete: 'username', value: account, readOnly: true, tabIndex: -1, 'aria-hidden': true, style: hidden }) : null,
    children({ submit, onLastField: undefined }),
    // a real (invisible) submit button: Enter in a field submits the form in every browser
    createElement('button', { type: 'submit', tabIndex: -1, 'aria-hidden': true, style: hidden }),
  );
}

/** Field hints for login forms (keyboard, autofill, no autocorrect/spellcheck), phone and web. */
export const loginFields = {
  /** the email you sign in with: password managers file the login under it */
  username: {
    autoCapitalize: 'none', autoCorrect: false, spellCheck: false, keyboardType: 'email-address',
    autoComplete: 'username', textContentType: 'username', importantForAutofill: 'yes', inputMode: 'email',
  },
  /** an email that isn't a login (forgot password) */
  email: {
    autoCapitalize: 'none', autoCorrect: false, spellCheck: false, keyboardType: 'email-address',
    autoComplete: 'email', textContentType: 'emailAddress', importantForAutofill: 'yes', inputMode: 'email',
  },
  currentPassword: { autoComplete: 'current-password', textContentType: 'password', importantForAutofill: 'yes', autoCorrect: false, spellCheck: false },
  newPassword: { autoComplete: 'new-password', textContentType: 'newPassword', importantForAutofill: 'yes', autoCorrect: false, spellCheck: false, passwordRules: 'minlength: 8; required: lower, upper; required: digit;' },
  /** your MATCHDAY @handle: not a login, so managers must not save or fill it as one */
  handle: { autoCapitalize: 'none', autoCorrect: false, spellCheck: false, autoComplete: 'off', textContentType: 'none', importantForAutofill: 'no' },
  name: { autoCapitalize: 'words', autoComplete: 'name', textContentType: 'name', importantForAutofill: 'yes' },
} as const;
