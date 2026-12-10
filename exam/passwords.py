import unicodedata


MAX_PASSWORD_LENGTH = 256


def has_password_special_character(password):
    return any(unicodedata.category(character)[0] in {"P", "S"} for character in password)


def password_policy_error(password, minimum_length=8):
    if not minimum_length <= len(password) <= MAX_PASSWORD_LENGTH:
        return f"Password must contain between {minimum_length} and {MAX_PASSWORD_LENGTH} characters."
    if not has_password_special_character(password):
        return "Password must include at least one special character, such as !@#$%."
    return None
