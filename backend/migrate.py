# migrate.py
import psycopg2
import os
from dotenv import load_dotenv

load_dotenv()

DATABASE_URL = os.getenv("DATABASE_URL")

def run_migration():
    conn = psycopg2.connect(DATABASE_URL)
    cur = conn.cursor()
    
    # Add new columns
    cur.execute("ALTER TABLE arq_sessions ADD COLUMN IF NOT EXISTS reminder_sent INTEGER DEFAULT 0")
    cur.execute("ALTER TABLE arq_sessions ADD COLUMN IF NOT EXISTS reminder_count INTEGER DEFAULT 0")
    cur.execute("ALTER TABLE arq_sessions ADD COLUMN IF NOT EXISTS last_reminder_at TEXT")
    
    conn.commit()
    cur.close()
    conn.close()
    
    print("✅ Migration completed successfully!")

if __name__ == "__main__":
    run_migration()