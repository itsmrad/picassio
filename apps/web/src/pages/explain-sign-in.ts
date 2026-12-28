/** What to tell someone whose sign-in was refused. Status 0: no answer came. */
export function explain({ code, status }: { code?: string; status: number }) {
  if (code === "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL" || code === "USER_ALREADY_EXISTS") {
    return { field: "email", text: "This email already has an account. Sign in instead." } as const;
  }
  if (code === "INVALID_EMAIL_OR_PASSWORD") {
    return { field: "password", text: "Email or password is wrong." } as const;
  }
  if (code === "TOO_MANY_GUESSES") {
    const text =
      "Too many tries for this account. Wait 15 minutes, or use a browser you have signed in with before.";
    return { field: "password", text } as const;
  }
  if (code === "account_not_linked") {
    return {
      field: "password",
      text: "This address has a password. Sign in with it, or reset it.",
    } as const;
  }
  if (status === 429) {
    return { field: "password", text: "Too many tries. Wait a minute, then try again." } as const;
  }
  const text = status
    ? "Something went wrong on our side. Try again in a moment."
    : "Can't reach the server. Check your connection, then try again.";
  return { field: "password", text } as const;
}
