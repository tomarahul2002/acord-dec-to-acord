from database import SessionLocal, AcordForm

db = SessionLocal()

# Clean old data
db.query(AcordForm).delete()
db.commit()

# Form 1: ACORD 25 - General Liability
form1 = AcordForm(
    form_code="ACORD_25",
    form_name="Certificate of Liability Insurance",
    insurance_type="General Liability",
    line_of_business="GL",
    keywords="liability,general,cgl,certificate",
    template_path="templates/ACORD_25_2010_05_Acroform.pdf"
)

# Form 2: ACORD 6 - Aviation
form2 = AcordForm(
    form_code="ACORD_6",
    form_name="Aviation Witness / Passenger Schedule",
    insurance_type="Aviation",
    line_of_business="Aviation",
    keywords="aviation,aircraft,passenger,witness",
    template_path="templates/ACORD_6_2009_05_Acroform.pdf"
)

db.add(form1)
db.add(form2)
db.commit()

count = db.query(AcordForm).count()
db.close()

print("Inserted forms count:", count)
