export const passwordRule = "At least 8 characters. A few unrelated words are easy to remember and hard to guess.";
export const emailField = { name: "email", label: "Email address", type: "email", autoComplete: "email", maxLength: 254 };
export const currentPassword = { name: "currentPassword", label: "Current password", type: "password", autoComplete: "current-password", maxLength: 256 };
export const newPassword = { name: "password", label: "New password", type: "password", autoComplete: "new-password", minLength: 8, maxLength: 128, hint: passwordRule };
export const confirmPassword = { ...newPassword, name: "confirmPassword", label: "Confirm password", hint: undefined };
export const nameField = { name: "name", label: "Full name", autoComplete: "name", maxLength: 100 };
export const phoneField = {
  name: "phone", label: "Phone number (optional)", type: "tel", autoComplete: "tel", inputMode: "tel", maxLength: 20, required: false,
};
