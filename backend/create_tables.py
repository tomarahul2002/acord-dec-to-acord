import psycopg2
import os
from dotenv import load_dotenv

load_dotenv()

DATABASE_URL = os.getenv("DATABASE_URL")

def create_tables():
    try:
        print("🔄 Connecting to database...")
        conn = psycopg2.connect(DATABASE_URL)
        cur = conn.cursor()
        
        # ARQ Sessions table
        cur.execute("""
            CREATE TABLE IF NOT EXISTS arq_sessions (
                id TEXT PRIMARY KEY,
                session_id TEXT NOT NULL,
                user_id TEXT NOT NULL,
                token TEXT UNIQUE NOT NULL,
                email TEXT NOT NULL,
                status TEXT DEFAULT 'pending',
                questions JSONB NOT NULL,
                answers JSONB DEFAULT '{}',
                expires_at TEXT NOT NULL,
                created_at TEXT NOT NULL,
                submitted_at TEXT,
                viewed_at TEXT
            )
        """)
        
        # ARQ Notifications table
        cur.execute("""
            CREATE TABLE IF NOT EXISTS arq_notifications (
                id TEXT PRIMARY KEY,
                arq_id TEXT NOT NULL,
                user_id TEXT NOT NULL,
                type TEXT NOT NULL,
                read_status INTEGER DEFAULT 0,
                created_at TEXT NOT NULL
            )
        """)
        
        conn.commit()
        cur.close()
        conn.close()
        
        print("✅ ARQ tables created successfully!")
        return True
    except Exception as e:
        print(f"❌ Error: {e}")
        return False

if __name__ == "__main__":
    create_tables()