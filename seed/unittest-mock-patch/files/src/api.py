from src.service import fetch_user


def display_for(user_id):
    user = fetch_user(user_id)
    return user["name"]
