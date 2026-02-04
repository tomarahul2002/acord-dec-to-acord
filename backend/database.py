# database.py

from sqlalchemy import create_engine, Column, Integer, String, Text
from sqlalchemy.ext.declarative import declarative_base
from sqlalchemy.orm import sessionmaker

DATABASE_URL = "sqlite:///./acord_forms.db"

engine = create_engine(
    DATABASE_URL, connect_args={"check_same_thread": False}
)

SessionLocal = sessionmaker(
    bind=engine,
    autoflush=False,
    autocommit=False
)

Base = declarative_base()

class AcordForm(Base):
    __tablename__ = "acord_forms"

    id = Column(Integer, primary_key=True, index=True)
    form_code = Column(String, index=True)      # ACORD_0006
    form_name = Column(String)                  # Certificate of Liability
    insurance_type = Column(String)             # General Liability, Aviation, etc.
    line_of_business = Column(String)           # GL, Aviation, Property
    keywords = Column(Text)                     # comma separated
    template_path = Column(String)              # path to PDF file
