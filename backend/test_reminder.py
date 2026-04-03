# test_reminder.py
import psycopg2
import os
import uuid
from datetime import datetime, timedelta
from dotenv import load_dotenv

load_dotenv()

DATABASE_URL = os.getenv("DATABASE_URL")

def create_test_entry():
    conn = psycopg2.connect(DATABASE_URL)
    cur = conn.cursor()
    
    # ✅ APNI EMAIL DALO YAHA
    your_email = "naresh@astreait.com"  # ← CHANGE KARO
    
    # PostgreSQL ke liye date calculation
    now = datetime.now()
    four_days_ago = (now - timedelta(days=4)).isoformat()
    seven_days_later = (now + timedelta(days=7)).isoformat()
    
    cur.execute("""
        INSERT INTO arq_sessions (
            id, session_id, user_id, token, email, status, questions, 
            created_at, expires_at, reminder_count
        ) VALUES (
            %s, %s, (SELECT id FROM users LIMIT 1), %s, %s, 'pending', %s,
            %s, %s, 0
        )
    """, (
        'test_' + str(uuid.uuid4()),
        'test_session_' + str(uuid.uuid4()),
        'test_token_' + str(uuid.uuid4()),
        your_email,
        '[]',  # questions
        four_days_ago,   # created_at - 4 days old
        seven_days_later  # expires_at - 7 days later
    ))
    
    conn.commit()
    cur.close()
    conn.close()
    
    print(f"✅ Test entry created for email: {your_email}")

if __name__ == "__main__":
    create_test_entry()