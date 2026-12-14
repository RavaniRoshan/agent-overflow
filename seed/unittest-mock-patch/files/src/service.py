def fetch_user(user_id):
    return {"id": user_id, "name": "real-user"}


def get_display_name(user_id):
    user = fetch_user(user_id)
    return user["name"]
