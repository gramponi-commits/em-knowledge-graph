"""
EM knowledge graph pipeline.

1. Harvest PubMed records (title, abstract, MeSH, keywords, publication types) for
   22 core emergency medicine journals, 2021-01-01 to the run date.
2. Drop letters, comments, editorials, news, errata and similar items.
3. Tag each article with one or more of 29 EM domains (keyword rules on title,
   author keywords, MeSH headings and repeated abstract mentions), then with
   subtopics inside each domain, and with a study design.
4. From OpenAlex, by DOI: citation counts and the countries of the authors' institutions.
5. Impact: year-normalised citation indicators inside this corpus.
6. Geography: output, specialisation and international co-authorship per country.
7. Galaxy: a 2-D layout of every article by text similarity (TF-IDF -> SVD -> UMAP).
8. Write data.json and galaxy.json for the website plus open tables in data/.

Usage:  python pipeline/em_map_pipeline.py [--cache DIR] [--out REPO_ROOT] [--no-galaxy]
Needs pandas; the galaxy step also needs scikit-learn and umap-learn; country
names use pycountry when it is installed.
"""
import argparse, json, os, re, time, urllib.parse, urllib.request
import xml.etree.ElementTree as ET
from itertools import combinations
import pandas as pd

END_DATE = "2026/12/11"
YEARS = list(range(2021, 2027))
JOURNALS = {  # name -> ISSN used in PubMed's [is] field
    "Annals of Emergency Medicine": "0196-0644", "Academic Emergency Medicine": "1069-6563",
    "Emergency Medicine Journal": "1472-0205", "Resuscitation": "0300-9572",
    "American Journal of Emergency Medicine": "0735-6757", "Journal of Emergency Medicine": "0736-4679",
    "European Journal of Emergency Medicine": "0969-9546", "Scand J Trauma Resusc Emerg Med": "1757-7241",
    "Western Journal of Emergency Medicine": "1936-900X", "CJEM": "1481-8035",
    "Emergency Medicine Australasia": "1742-6731", "Prehospital Emergency Care": "1090-3127",
    "JACEP Open": "2688-1152", "Internal and Emergency Medicine": "1828-0447",
    "BMC Emergency Medicine": "1471-227X", "Pediatric Emergency Care": "0749-5161",
    "AEM Education and Training": "2472-5390", "Resuscitation Plus": "2666-5204",
    "World Journal of Emergency Medicine": "1920-8642", "Clinical and Experimental Emergency Medicine": "2383-4625",
    "Prehospital and Disaster Medicine": "1049-023X", "Emergencias": "1137-6821",
}
ABBR = {'Annals of Emergency Medicine': 'Ann Emerg Med', 'Academic Emergency Medicine': 'Acad Emerg Med', 'Emergency Medicine Journal': 'EMJ',
        'Resuscitation': 'Resuscitation', 'Resuscitation Plus': 'Resusc Plus', 'American Journal of Emergency Medicine': 'AJEM',
        'Journal of Emergency Medicine': 'J Emerg Med', 'European Journal of Emergency Medicine': 'Eur J Emerg Med',
        'Scand J Trauma Resusc Emerg Med': 'SJTREM', 'Western Journal of Emergency Medicine': 'WestJEM', 'CJEM': 'CJEM',
        'Emergency Medicine Australasia': 'EMA', 'Prehospital Emergency Care': 'Prehosp Emerg Care', 'JACEP Open': 'JACEP Open',
        'Internal and Emergency Medicine': 'Intern Emerg Med', 'BMC Emergency Medicine': 'BMC Emerg Med',
        'Pediatric Emergency Care': 'Pediatr Emerg Care', 'AEM Education and Training': 'AEM Educ Train',
        'World Journal of Emergency Medicine': 'World J Emerg Med', 'Clinical and Experimental Emergency Medicine': 'CEEM',
        'Prehospital and Disaster Medicine': 'Prehosp Disaster Med', 'Emergencias': 'Emergencias'}
EXCL = {"Letter", "Comment", "Editorial", "News", "Published Erratum", "Retraction of Publication", "Retracted Publication",
        "Biography", "Portrait", "Congress", "Interview", "Personal Narrative", "Patient Education Handout", "Expression of Concern"}

# ---------------------------------------------------------------- harvest
EU = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/"

def eget(fn, params, raw=False):
    u = EU + fn + "?" + urllib.parse.urlencode({**params, "tool": "em_map", "email": "research-map@example.org"})
    for i in range(5):
        try:
            with urllib.request.urlopen(u, timeout=120) as r:
                b = r.read()
                return b if raw else json.loads(b)
        except Exception as e:  # retry with backoff
            err = e; time.sleep(3 * (i + 1))
    raise err

def parse(xmlb):
    out = []
    for a in ET.fromstring(xmlb).findall(".//PubmedArticle"):
        mc = a.find("MedlineCitation"); art = mc.find("Article")
        title = "".join(art.find("ArticleTitle").itertext()) if art.find("ArticleTitle") is not None else ""
        abs_ = " ".join("".join(x.itertext()) for x in art.findall("Abstract/AbstractText"))
        y = art.findtext("Journal/JournalIssue/PubDate/Year") or (art.findtext("Journal/JournalIssue/PubDate/MedlineDate") or "")[:4]
        doi = next((e.text for e in a.findall("PubmedData/ArticleIdList/ArticleId") if e.get("IdType") == "doi"), None)
        out.append(dict(pmid=mc.findtext("PMID"), doi=doi, title=title, abstract=abs_,
                        year=int(y) if y and y.isdigit() else None,
                        ptypes="; ".join(p.text for p in art.findall("PublicationTypeList/PublicationType")),
                        mesh="; ".join(m.findtext("DescriptorName") for m in mc.findall("MeshHeadingList/MeshHeading")),
                        keywords="; ".join((k.text or "") for k in mc.findall("KeywordList/Keyword"))))
    return out

def pm_harvest(term):
    s = eget("esearch.fcgi", {"db": "pubmed", "term": term, "usehistory": "y", "retmax": 0, "retmode": "json"})["esearchresult"]
    rows = []
    for start in range(0, int(s["count"]), 500):
        x = eget("efetch.fcgi", {"db": "pubmed", "query_key": s["querykey"], "WebEnv": s["webenv"],
                                 "retstart": start, "retmax": 500, "retmode": "xml"}, raw=True)
        rows += parse(x); time.sleep(0.4)
    return pd.DataFrame(rows)

def harvest_all(cache):
    frames = []
    for name, issn in JOURNALS.items():
        fp = os.path.join(cache, f"pm_{issn}.pkl")
        if os.path.exists(fp):
            df = pd.read_pickle(fp)
        else:
            df = pm_harvest(f'"{issn}"[is] AND 2021/01/01:{END_DATE}[dp]'); df["journal"] = name; df.to_pickle(fp)
        frames.append(df)
    return pd.concat(frames, ignore_index=True)

# ---------------------------------------------------------------- domains: (text rule, MeSH rule)
R = {
 "Cardiac arrest & resuscitation": (r"cardiac arrest|cardiopulmonary resusc|\bcpr\b|\bohca\b|\bihca\b|defibrillat|\brosc\b|return of spontaneous circulation|\becpr\b|extracorporeal cardiopulmonary|post-?resuscitation|post-cardiac arrest|bystander",
                                    r"^Heart Arrest|^Out-of-Hospital Cardiac Arrest|^Cardiopulmonary Resuscitation|^Defibrillators"),
 "Trauma & injury": (r"trauma(?!tic stress)|(?<!kidney )(?<!lung )(?<!myocardial )(?<!anoxic brain )(?<!hypoxic brain )(?<!liver )(?<!renal )injur|fracture|haemorrhag(?:e|ic) shock|hemorrhagic shock|\btbi\b|concussion|gunshot|firearm|stab wound|burns?\b|motor vehicle|road traffic|polytrauma|\bfalls?\b(?! asleep)",
                     r"^Wounds and Injuries|^Craniocerebral Trauma|^Brain Injuries, Traumatic|^Fractures|^Accidental Falls|^Burns|^Multiple Trauma|^Firearms|^Accidents, Traffic|^Wounds, Gunshot|^Wounds, Stab|^Athletic Injuries|^Spinal Injuries|^Hip Fractures"),
 "Sepsis & infectious disease": (r"sepsis|septic|bacteremia|bacteraemia|antibiotic|antimicrobial|pneumonia|urinary tract infection|cellulitis|meningitis|\bhiv\b|syphilis|infection",
                                 r"^Sepsis|^Shock, Septic|^Bacterial Infections|^Pneumonia|^Anti-Bacterial Agents|^Urinary Tract Infections|^HIV|^Communicable Diseases|^Infections"),
 "COVID-19 & respiratory viruses": (r"covid|sars-cov|coronavirus disease|pandemic|influenza|\brsv\b|respiratory syncytial", r"^COVID-19|^SARS-CoV-2|^Pandemics|^Influenza"),
 "Cardiovascular emergencies": (r"myocardial infarction|acute coronary|\bstemi\b|\bnstemi\b|occlusion mi|\bomi\b|troponin|chest pain|pulmonary embol|atrial fibrillation|syncope|heart failure|aortic dissection|arrhythmi|tachycardia|hypertensi|venous thrombo",
                                r"^Myocardial Infarction|^Acute Coronary|^ST Elevation|^Chest Pain|^Pulmonary Embolism|^Atrial Fibrillation|^Syncope|^Heart Failure|^Aortic Dissection|^Arrhythmias|^Troponin|^Venous Thrombo|^Hypertension"),
 "ECG & cardiac diagnostics": (r"electrocardiogra|\becg\b|\bekg\b", r"^Electrocardiography"),
 "Stroke & neurology": (r"(?<!heat)(?<!heat )(?<!sun)stroke|thrombectomy|thrombolysis|seizure|epilep|status epilepticus|headache|migraine|vertigo|dizziness|intracranial hemorrhage|subarachnoid|transient ischemic",
                        r"^Stroke|^Ischemic Stroke|^Seizures|^Epilepsy|^Status Epilepticus|^Headache|^Vertigo|^Dizziness|^Intracranial Hemorrhage|^Subarachnoid|^Thrombectomy|^Thrombolytic"),
 "Toxicology & substance use": (r"overdose|opioid use disorder|poisoning|toxicity|intoxicat|naloxone|buprenorphine|alcohol use|alcohol withdrawal|substance use|cannabi|methamphetamine|fentanyl|xylazine|toxicolog|envenom",
                                r"^Drug Overdose|^Opioid-Related Disorders|^Poisoning|^Substance-Related|^Alcohol|^Naloxone|^Buprenorphine|^Cannabis|^Marijuana|Poisoning$|^Snake Bites"),
 "Pain, analgesia & sedation": (r"analges|pain (?:management|control|relief|treatment|score|scores|scale|medication)|treat(?:ment|ing)? (?:of )?(?:acute )?pain|ketamine|procedural sedation|\bsedation\b|nerve block|opioid prescri|opioid-sparing|lidocaine|regional anesthesia",
                                r"^Analgesi|^Pain Management|^Ketamine|^Conscious Sedation|^Deep Sedation|^Nerve Block|^Anesthesia, Local|^Anesthesia, Conduction|^Analgesics"),
 "Airway & critical care": (r"intubation|airway|laryngoscop|mechanical ventilation|critically ill|critical care|\bicu\b|intensive care|vasopressor|non-?invasive ventilation|high-flow|oxygen therapy|respiratory failure|\bshock\b|fluid resuscitation",
                            r"^Intubation|^Airway Management|^Laryngoscop|^Respiration, Artificial|^Critical Illness|^Critical Care|^Intensive Care Units|^Shock|^Vasoconstrictor|^Noninvasive Ventilation|^Oxygen Inhalation|^Respiratory Insufficiency|^Fluid Therapy"),
 "Point-of-care ultrasound": (r"ultrasound|ultrasonograph|\bpocus\b|sonograph|echocardiograph", r"^Ultrasonography|^Point-of-Care|^Echocardiography"),
 "Diagnostic imaging": (r"computed tomography|\bct\b|\bcta\b|radiograph|x-ray|\bmri\b|magnetic resonance|imaging utili|neuroimaging", r"^Tomography, X-Ray|^Radiography|^Magnetic Resonance Imaging|^Diagnostic Imaging"),
 "Pediatric EM": (r"pediatric|paediatric|child|infant|neonat|adolescen|youth|kids", r"^Child$|^Child, Preschool|^Infant|^Adolescent$|^Pediatric"),
 "Geriatric EM": (r"older adult|older patient|elderly|geriatric|nursing home|frail|dementia|delirium|aged 65", r"^Geriatric|^Frail Elderly|^Frailty|^Homes for the Aged|^Nursing Homes|^Dementia|^Delirium"),
 "Mental health & behavioral": (r"psychiatr|mental health|suicid|self-harm|agitation|behavioral health|depressi|anxiety|psychosis",
                                r"^Mental Disorders|^Suicid|^Self-Injurious|^Psychomotor Agitation|^Depressi|^Anxiety|^Psychotic|^Mental Health|^Emergency Services, Psychiatric"),
 "Violence & safety": (r"intimate partner|domestic violence|violence against|workplace violence|child abuse|maltreatment|elder abuse|human trafficking|sexual assault|patient safety|medical error|diagnostic error|adverse event",
                       r"^Intimate Partner|^Domestic Violence|^Workplace Violence|^Child Abuse|^Elder Abuse|^Sex Offenses|^Patient Safety|^Medical Errors|^Diagnostic Errors"),
 "ED operations, crowding & flow": (r"crowding|overcrowd|boarding|length of stay|throughput|left without being seen|wait(ing)? time|patient flow|staffing|capacity|frequent (user|visitor)|observation unit|quality improvement|ambulance offload",
                                    r"^Crowding|^Length of Stay|^Patient Admission|^Waiting Lists|^Time-to-Treatment|^Quality Improvement|^Workload|^Clinical Decision Unit"),
 "Triage & risk prediction": (r"triage|early warning|risk score|risk stratif|clinical decision rule|decision instrument|decision tool|\bnews2?\b|\bqsofa\b|prediction model|predictive model|prognostic|nomogram",
                              r"^Triage|^Early Warning Score|^Risk Assessment|^Decision Support Techniques|^Clinical Decision Rules|^Prognosis$|^Clinical Decision-Making"),
 "Prehospital & EMS": (r"prehospital|pre-hospital|emergency medical service|\bems\b|ambulance|paramedic|dispatch|helicopter|out-of-hospital|emergency medical technician|\bhems\b",
                       r"^Emergency Medical Services|^Ambulances|^Paramedics|^Emergency Medical Technicians|^Emergency Medical Dispatch|^Air Ambulances"),
 "Disaster, global & environmental": (r"disaster|mass casualty|earthquake|flood|\bwar\b|armed conflict|humanitarian|global health|low- and middle-income|\blmic|refugee|heat wave|heat-related|climate|accidental hypotherm|drowning|frostbite|altitude|wilderness|military|combat|avalanche|mountain rescue|heat ?stroke|lightning|diving|decompression",
                                      r"^Disasters|^Mass Casualty|^Earthquakes|^Floods|^Armed Conflicts|^Warfare|^Refugees|^Developing Countries|^Global Health|^Climate Change|^Heat Stress|^Drowning|^Military"),
 "Education, training & simulation": (r"residency|resident physicians?|(?:EM|emergency medicine|medicine|surgery|surgical|pediatric|paediatric|junior) residents?|residents? (?:education|training|wellness|physicians?|performance)|medical education|education(?:al)? (?:intervention|program|curricul)|curricul|simulation|simulated|teaching|learner|trainee|medical students?|competenc|milestone|feedback|\bmatch\b|clerkship|fellowship|podcast|bootcamp",
                                      r"^Internship and Residency|^Education, Medical|^Simulation Training|^Clinical Competence|^Students, Medical|^Curriculum|^Teaching|^Manikins"),
 "Workforce, wellness & careers": (r"burnout|wellness|well-being|wellbeing|workforce|faculty|gender (gap|disparit|equity)|women in|career|attrition|physician assistant|nurse practitioner|moral injury|compensation|productivity|advanced practice|scope of practice|retention|turnover|shift work|night shift",
                                   r"^Burnout|^Physicians, Women|^Workforce|^Faculty, Medical|^Career|^Job Satisfaction|^Occupational Stress"),
 "Equity, social needs & policy": (r"disparit|inequit|health equity|racial|racism|race and ethnicity|social determinant|social need|insurance|medicaid|medicare|uninsured|homeless|housing|food insecurity|socioeconomic|deprivation|\bpolicy|legislation|cost|billing|reimburse|malpractice|interpreter|limited english",
                                   r"^Healthcare Disparities|^Health Inequities|^Racism|^Social Determinants|^Insurance|^Medicaid|^Medicare|^Medically Uninsured|^Ill-Housed|^Homeless|^Socioeconomic|^Health Policy|^Costs and Cost Analysis|^Health Care Costs|^Malpractice|^Racial Groups|^Ethnicity"),
 "AI, digital health & telemedicine": (r"artificial intelligence|machine learning|deep learning|neural network|large language model|generative|chatgpt|gpt-4|\bllms?\b|natural language processing|telemedicine|telehealth|virtual care|digital health|electronic health record|clinical decision support|smartphone|wearable",
                                       r"^Artificial Intelligence|^Machine Learning|^Deep Learning|^Natural Language Processing|^Telemedicine|^Electronic Health Records|^Decision Support Systems, Clinical|^Neural Networks"),
 "Obstetric & gynecologic": (r"pregnan|obstetric|ectopic|postpartum|gynecolog|miscarriage|vaginal bleeding|preeclampsia", r"^Pregnancy|^Pregnancy Complications|^Obstetric|^Postpartum|^Genital Diseases, Female"),
 "Abdominal, GI & genitourinary": (r"appendicitis|abdominal pain|cholecyst|bowel obstruction|gastrointestinal bleed|upper gi bleed|pancreatitis|kidney stone|renal colic|nephrolith|urolith|testicular torsion|hernia|diverticulitis",
                                   r"^Abdominal Pain|^Appendicitis|^Cholecystitis|^Intestinal Obstruction|^Gastrointestinal Hemorrhage|^Pancreatitis|^Kidney Calculi|^Urolithiasis|^Spermatic Cord Torsion|^Diverticulitis"),
 "Allergy, endocrine & metabolic": (r"anaphyla|angioedema|diabetic ketoacidosis|\bdka\b|hypoglyc|hyperglyc|hyperkal|hyponatr|electrolyte|adrenal|thyroid|acute kidney injury|rhabdomyolysis",
                                    r"^Anaphylaxis|^Angioedema|^Diabetic Ketoacidosis|^Hypoglycemia|^Hyperkalemia|^Hyponatremia|^Water-Electrolyte|^Acute Kidney Injury|^Rhabdomyolysis|^Thyroid"),
 "Eye, ENT, dental & skin": (r"ocular|\beyes?\b|corneal|vision loss|retinal|epistaxis|otitis|dental|odontogenic|peritonsillar|pharyngitis|tonsil|abscess|laceration|wound care|rash|dermat",
                             r"^Eye Diseases|^Eye Injuries|^Corneal|^Epistaxis|^Otitis|^Tooth|^Stomatognathic|^Peritonsillar|^Pharyngitis|^Abscess|^Lacerations|^Skin Diseases"),
 "Hematology & oncology": (r"anticoagula|sickle cell|anemia|transfusion|cancer|oncolog|malignan|neutropeni|bleeding on|reversal agent",
                           r"^Anticoagulants|^Anemia, Sickle Cell|^Blood Transfusion|^Neoplasms|^Febrile Neutropenia|^Hemorrhagic Disorders"),
}

# ---------------------------------------------------------------- subtopics within each domain (text rules)
SUB = {
"Cardiac arrest & resuscitation": {
 "Out-of-hospital cardiac arrest": r"out-of-hospital cardiac arrest|out of hospital cardiac arrest|\bohca\b",
 "In-hospital cardiac arrest": r"in-hospital cardiac arrest|in hospital cardiac arrest|\bihca\b",
 "Bystander CPR & public AEDs": r"bystander|lay ?(?:person|rescuer|responder)|public access defibrillat|\baed\b|automated external defibrillator|dispatcher-assisted|telephone cpr|t-cpr|first responder|community responder|smartphone",
 "ECPR & mechanical support": r"\becpr\b|extracorporeal cardiopulmonary|extracorporeal membrane|\becmo\b|mechanical cpr|mechanical chest compression|lucas",
 "Drugs in arrest (adrenaline, amiodarone)": r"adrenaline|epinephrine|amiodarone|lidocaine|vasopressin|calcium|bicarbonate",
 "Airway during CPR": r"airway|intubation|supraglottic|i-gel|laryngeal tube|bag-valve|ventilation during",
 "Post-arrest care & temperature control": r"post-?resuscitation care|post-cardiac arrest|targeted temperature|temperature control|therapeutic hypotherm|hypothermia|coronary angiography after|blood pressure target|oxygen target",
 "Neurological outcome & prognostication": r"prognosticat|neuron-specific enolase|\bnse\b|neurological outcome|cerebral performance|\bcpc\b|survivor|quality of life|long-term outcome|brain injury",
 "CPR quality & training": r"cpr quality|chest compression (?:depth|rate|fraction)|compression quality|manikin|training|course|feedback device|education",
 "Pediatric & neonatal resuscitation": r"pediatric|paediatric|child|infant|neonat|newborn",
},
"Trauma & injury": {
 "Traumatic brain injury & concussion": r"traumatic brain|\btbi\b|head injur|head trauma|concussion|intracranial",
 "Haemorrhage control & transfusion": r"haemorrhag|hemorrhag|transfusion|whole blood|tranexamic|\btxa\b|tourniquet|\breboa\b|massive transfusion",
 "Fractures & orthopaedic injury": r"fracture|dislocat|orthop|hip fracture|wrist|ankle",
 "Falls in older adults": r"\bfalls?\b.{0,40}(?:older|elderly|geriatric)|(?:older|elderly|geriatric).{0,40}\bfalls?\b|ground-level fall",
 "Firearm & penetrating injury": r"firearm|gunshot|penetrating|stab|shooting",
 "Road traffic & e-scooters": r"motor vehicle|road traffic|traffic|e-scooter|scooter|bicycl|motorcycl|helmet",
 "Burns": r"\bburns?\b|thermal injur",
 "Trauma systems & triage": r"trauma (?:system|center|centre|team|activation|triage|registry)|undertriage|overtriage|field triage",
 "Spine & cervical imaging": r"cervical spine|c-spine|spinal (?:cord|injur|immobili)|nexus|canadian c-spine",
},
"Sepsis & infectious disease": {
 "Sepsis recognition & screening": r"screening|qsofa|\bsirs\b|early warning|recognition|identif|lactate|biomarker|procalcitonin",
 "Antibiotic timing & stewardship": r"antibiotic|antimicrobial|stewardship|time-to-antibiotic|resistance",
 "Fluids & vasopressors in sepsis": r"fluid|crystalloid|vasopressor|norepinephrine|noradrenaline|septic shock",
 "Pneumonia & respiratory infection": r"pneumonia|respiratory (?:tract )?infection|bronchiolitis",
 "Urinary & skin infections": r"urinary tract|\buti\b|pyelonephritis|cellulitis|abscess|skin and soft tissue",
 "Febrile infants & children": r"febrile infant|fever.{0,30}(?:infant|child)|(?:infant|child).{0,30}fever|bacteraemia|bacteremia|meningitis",
 "HIV, STI & hepatitis screening": r"\bhiv\b|syphilis|chlamydia|gonorr|sexually transmitted|hepatitis",
},
"COVID-19 & respiratory viruses": {
 "COVID-19 clinical care": r"covid-19 patients|sars-cov-2 infection|covid pneumonia|oxygen|prone|mortality|severity",
 "Pandemic impact on ED visits": r"(?:visits|volume|utili[sz]ation|presentations|attendances).{0,60}(?:pandemic|covid|lockdown)|(?:pandemic|covid|lockdown).{0,60}(?:visits|volume|utili[sz]ation|presentations|attendances)",
 "Pandemic & cardiac arrest/EMS": r"cardiac arrest|ems|ambulance|prehospital|resuscitation",
 "Staff safety & PPE": r"personal protective|\bppe\b|aerosol|health ?care workers?|staff|burnout|vaccinat",
 "Influenza & RSV": r"influenza|\brsv\b|respiratory syncytial",
 "Long COVID & post-pandemic": r"long covid|post-covid|post-pandemic|after the pandemic",
},
"Cardiovascular emergencies": {
 "Chest pain & ACS pathways": r"chest pain|acute coronary|myocardial infarction|\bstemi\b|\bnstemi\b|troponin|heart score|accelerated diagnostic",
 "Occlusion MI (OMI)": r"occlusion myocardial|\bomi\b|occlusion mi",
 "Pulmonary embolism": r"pulmonary embol|\bpe\b rule|\bperc\b|d-dimer|wells score|venous thrombo",
 "Atrial fibrillation & arrhythmias": r"atrial fibrillation|atrial flutter|arrhythmi|tachycardia|bradycardia|cardioversion",
 "Syncope": r"syncope",
 "Aortic emergencies": r"aortic dissection|aortic aneurysm|aortic syndrome",
 "Heart failure & hypertension": r"heart failure|pulmonary oedema|pulmonary edema|hypertensi",
},
"ECG & cardiac diagnostics": {
 "STEMI & OMI on ECG": r"stemi|occlusion|st-segment|st elevation|ischemi|ischaemi",
 "AI-ECG": r"artificial intelligence|machine learning|deep learning|neural network|\bai\b",
 "Arrhythmia interpretation": r"arrhythmi|atrial fibrillation|qt|brugada|wide complex|tachycardia",
 "Prehospital ECG": r"prehospital|ems|paramedic|ambulance",
},
"Stroke & neurology": {
 "Acute stroke & thrombectomy": r"stroke|thrombectomy|large vessel occlusion|\blvo\b|thrombolysis|alteplase|tenecteplase",
 "Prehospital stroke scales": r"prehospital|ems|stroke scale|race scale|mobile stroke",
 "Intracranial haemorrhage & SAH": r"intracranial h[ae]morrh|subarachnoid|\bsah\b|anticoagula",
 "Seizures & status epilepticus": r"seizure|status epilepticus|epilep",
 "Headache": r"headache|migraine",
 "Dizziness & vertigo": r"dizz|vertigo|\bhints\b",
},
"Toxicology & substance use": {
 "Opioid overdose & naloxone": r"opioid|naloxone|fentanyl|xylazine|nitazene|heroin",
 "ED-initiated buprenorphine": r"buprenorphine|opioid use disorder|\boud\b|medication for opioid",
 "Alcohol & withdrawal": r"alcohol|withdrawal|delirium tremens",
 "Cannabis & stimulants": r"cannabi|marijuana|cannabinoid hyperemesis|methamphetamine|cocaine|stimulant",
 "Poisoning & antidotes": r"poisoning|antidote|toxicity|ingestion|acetaminophen|paracetamol|carbon monoxide|poison control",
 "Envenomation": r"snake|envenom|antivenom|scorpion|spider",
},
"Pain, analgesia & sedation": {
 "Ketamine": r"ketamine",
 "Nerve blocks & regional anaesthesia": r"nerve block|regional an[a]?esthesia|fascia iliaca|serratus|ultrasound-guided block",
 "Opioid prescribing & opioid-sparing": r"opioid prescri|opioid-sparing|opioid-free|non-opioid",
 "Procedural sedation": r"procedural sedation|sedation|propofol|nitrous oxide",
 "Pain in children": r"child|pediatric|paediatric|infant",
 "Agitation & chemical restraint": r"agitation|droperidol|haloperidol|olanzapine|midazolam|restraint",
},
"Airway & critical care": {
 "Intubation & first-pass success": r"intubation|first-pass|laryngoscop|bougie|video laryngoscop|rapid sequence|\brsi\b",
 "Oxygen & non-invasive ventilation": r"high-flow|nasal cannula|non-?invasive ventilation|\bniv\b|cpap|oxygen",
 "Shock & vasopressors": r"shock|vasopressor|norepinephrine|noradrenaline|push-dose",
 "Mechanical ventilation in the ED": r"mechanical ventilation|ventilator|lung-protective",
 "Critically ill patients & ICU interface": r"critically ill|intensive care|\bicu\b|resuscitation unit|critical care",
},
"Point-of-care ultrasound": {
 "Cardiac & lung POCUS": r"lung ultrasound|b-lines|echocardiograph|cardiac ultrasound|ejection fraction|\bivc\b|inferior vena cava",
 "Trauma eFAST": r"\bfast\b|e-?fast|focused assessment with sonography",
 "Ultrasound-guided procedures": r"ultrasound-guided|vascular access|cannulation|nerve block|peripheral iv",
 "POCUS in cardiac arrest": r"cardiac arrest|resuscitation|\bcpr\b",
 "Training & credentialing": r"training|education|credential|competenc|curricul|learner",
 "Musculoskeletal & soft tissue": r"fracture|abscess|soft tissue|musculoskeletal|tendon",
},
"Diagnostic imaging": {
 "CT use & appropriateness": r"computed tomography|\bct\b|imaging utili|appropriate|overuse|low-value",
 "Head CT decision rules": r"head ct|canadian ct head|pecarn|catch|head injury rule",
 "Radiation & contrast": r"radiation|contrast|kidney injury",
 "MRI in the ED": r"\bmri\b|magnetic resonance",
},
"Triage & risk prediction": {
 "Triage systems (ESI, MTS, CTAS)": r"triage|emergency severity index|\besi\b|manchester|\bmts\b|ctas|ats\b",
 "Early warning scores": r"early warning|\bnews2?\b|\bmews\b|qsofa|shock index",
 "Clinical decision rules": r"decision rule|decision instrument|clinical decision|validation of|derivation",
 "Machine-learning prediction": r"machine learning|artificial intelligence|deep learning|prediction model|nomogram",
 "Mortality & disposition prediction": r"mortality|admission|disposition|deterioration|in-hospital death",
},
"AI, digital health & telemedicine": {
 "Large language models & ChatGPT": r"large language|\bllms?\b|chatgpt|gpt-4|generative|gemini|claude",
 "Machine learning models": r"machine learning|deep learning|neural network|random forest|gradient boost|xgboost",
 "Telemedicine & virtual care": r"telemedicine|telehealth|virtual|video consult|remote",
 "EHR, alerts & decision support": r"electronic health record|\behr\b|alert|decision support|documentation",
 "Apps, wearables & dispatch tech": r"smartphone|app\b|wearable|drone|text message",
},
"Pediatric EM": {
 "Febrile infants": r"febrile infant|fever|bacteremia|bacteraemia|meningitis|\buti\b",
 "Pediatric head trauma (PECARN)": r"head (?:trauma|injur)|pecarn|concussion|\btbi\b",
 "Child maltreatment": r"abuse|maltreatment|non-accidental|neglect",
 "Pediatric readiness & EMS": r"readiness|prehospital|ems|ambulance|transfer",
 "Pediatric mental health": r"mental health|suicid|psychiatr|behavioral|self-harm|boarding",
 "Pediatric ingestions & poisoning": r"ingestion|poison|button batter|magnet|cannabis",
 "Pediatric trauma & fractures": r"fracture|trauma|injur",
 "Pediatric sedation & pain": r"sedation|analges|ketamine|nitrous|pain (?:management|control|relief|score|scores|scale)",
 "Pediatric imaging & POCUS": r"ultrasound|pocus|imaging|computed tomography|\bct\b|radiograph",
 "Pediatric infections & respiratory": r"infection|sepsis|pneumonia|respiratory|bronchiolitis|asthma",
},
"Geriatric EM": {
 "Delirium & dementia": r"delirium|dementia|cognitive",
 "Falls & frailty": r"\bfalls?\b|frail",
 "Polypharmacy & medication safety": r"polypharmacy|medication|prescri|beers",
 "Nursing homes & transitions": r"nursing home|long-term care|residential aged care|transition|discharge",
 "Geriatric ED models": r"geriatric (?:emergency department|ed)|geriatric assessment|\bgeda\b|age-friendly",
 "Goals of care & palliative": r"palliative|goals of care|end-of-life|advance care",
},
"Mental health & behavioral": {
 "Suicide risk & self-harm": r"suicid|self-harm|self harm",
 "Psychiatric boarding": r"boarding|length of stay|psychiatric (?:holds?|admission)",
 "Agitation management": r"agitation|restraint|sedation|violent",
 "Substance-related psychiatric visits": r"substance|alcohol|psychosis|methamphetamine",
},
"Violence & safety": {
 "Workplace violence against staff": r"workplace violence|violence against|aggression|assault on staff",
 "Intimate partner & sexual violence": r"intimate partner|domestic violence|sexual assault|strangulation|trafficking",
 "Child & elder abuse": r"child abuse|maltreatment|elder abuse|neglect",
 "Diagnostic error & patient safety": r"diagnostic error|missed diagnos|medical error|patient safety|adverse event|malpractice",
},
"Prehospital & EMS": {
 "Dispatch & response times": r"dispatch|response time|call-taker|emergency call|111|911|112",
 "Helicopter & critical care transport": r"helicopter|\bhems\b|air ambulance|critical care transport|retrieval",
 "Prehospital airway & drugs": r"airway|intubation|ketamine|analges|medication|drug",
 "Ambulance offloading & EMS workload": r"offload|ambulance ramping|turnaround|workload|non-conveyance|non-transport|alternative destination",
 "Paramedic practice & education": r"paramedic|emergency medical technician|\bemt\b|scope of practice|education|training",
 "OHCA systems of care": r"cardiac arrest|resuscitation|cpr",
},
"Disaster, global & environmental": {
 "Mass casualty & disaster response": r"mass casualty|disaster|earthquake|flood|terror|bomb|hurricane",
 "War & conflict medicine": r"\bwar\b|conflict|military|combat|ukraine|gaza|battlefield",
 "Global EM & LMICs": r"low- and middle-income|\blmic|africa|global|resource-limited",
 "Heat & climate": r"heat|climate|wildfire",
 "Wilderness & mountain": r"wilderness|mountain|avalanche|altitude|drowning|accidental hypotherm|diving",
},
"ED operations, crowding & flow": {
 "Crowding & boarding": r"crowding|overcrowd|boarding|access block|exit block",
 "Length of stay & throughput": r"length of stay|throughput|door-to|wait|left without being seen|\blwbs\b",
 "Frequent users & repeat visits": r"frequent|high utili|repeat visit|return visit|revisit",
 "Fast track, observation & new models": r"fast track|observation unit|split flow|provider in triage|virtual|hospital at home|urgent care",
 "Quality improvement": r"quality improvement|\bqi\b|lean|plan-do-study-act|pdsa",
},
"Education, training & simulation": {
 "Simulation-based training": r"simulat|manikin|mannequin|virtual reality",
 "Residency & assessment": r"residen|milestone|entrustable|assessment|competenc|feedback|match",
 "Medical students & clerkships": r"medical student|clerkship|undergraduate",
 "FOAMed, podcasts & digital learning": r"podcast|social media|foamed|online|video|twitter|blog",
 "Procedural skills": r"procedur|ultrasound training|airway training|skill",
},
"Workforce, wellness & careers": {
 "Burnout & wellbeing": r"burnout|well-?being|wellness|moral injury|stress|resilience",
 "Gender & diversity in EM": r"gender|women|female physicians|diversity|underrepresented|race",
 "Workforce supply & APPs": r"workforce|staffing|physician assistant|nurse practitioner|advanced practice|retention|attrition|shortage",
 "Night shifts & scheduling": r"night shift|shift work|schedul|circadian|fatigue|sleep",
},
"Equity, social needs & policy": {
 "Racial & ethnic disparities": r"racial|race|ethnic|black|hispanic|racism|disparit",
 "Social needs & homelessness": r"homeless|housing|food insecurity|social need|social determinant|deprivation",
 "Insurance, costs & billing": r"insurance|medicaid|medicare|uninsured|cost|billing|payment|reimburse",
 "Language & interpreters": r"language|interpreter|limited english",
 "Rural access & policy": r"rural|access|policy|legislation|law",
},
"Obstetric & gynecologic": {
 "Early pregnancy & ectopic": r"ectopic|early pregnancy|miscarriage|first trimester",
 "Pregnancy emergencies": r"pregnan|preeclampsia|eclampsia|postpartum|obstetric",
 "Contraception & reproductive health": r"contracept|abortion|reproductive",
},
"Abdominal, GI & genitourinary": {
 "Appendicitis": r"appendicitis|appendix",
 "Renal colic & stones": r"renal colic|kidney stone|nephrolith|urolith|ureteral",
 "GI bleeding": r"gastrointestinal bleed|upper gi|lower gi|hematemesis|melena",
 "Biliary & pancreatitis": r"cholecyst|biliary|gallstone|pancreatitis",
 "Testicular & ovarian torsion": r"torsion",
},
"Allergy, endocrine & metabolic": {
 "Anaphylaxis & angioedema": r"anaphyla|angioedema|allerg",
 "Diabetic emergencies": r"ketoacidosis|\bdka\b|hypoglyc|hyperglyc|diabet",
 "Electrolytes (K, Na)": r"hyperkal|hypokal|hyponatr|hypernatr|potassium|sodium|electrolyte",
 "AKI & rhabdomyolysis": r"kidney injury|\baki\b|rhabdomyolysis",
},
"Eye, ENT, dental & skin": {
 "Eye emergencies": r"eye|ocular|corneal|vision|retinal|orbital",
 "ENT emergencies": r"epistaxis|peritonsillar|otitis|pharyngitis|tonsil|foreign body",
 "Dental & facial": r"dental|odontogenic|tooth|facial|mandib",
 "Wounds & skin": r"laceration|wound|abscess|rash|skin|cellulitis",
},
"Hematology & oncology": {
 "Anticoagulation & reversal": r"anticoagula|reversal|andexanet|prothrombin complex|warfarin|doac",
 "Sickle cell disease": r"sickle",
 "Oncologic emergencies & neutropenia": r"cancer|oncolog|neutropeni|malignan|tumou?r",
 "Transfusion & anaemia": r"transfusion|anemia|anaemia",
},
}

DESC = {
 "Cardiac arrest & resuscitation": "Getting hearts restarted: bystander CPR, defibrillation, ECPR, drugs, and what happens to survivors.",
 "Trauma & injury": "Injured patients from the roadside to the resus bay: head injury, bleeding, fractures, falls and violence.",
 "Sepsis & infectious disease": "Spotting and treating infection early: sepsis screening, antibiotics, fluids and common infections.",
 "COVID-19 & respiratory viruses": "How the pandemic reshaped emergency care, and the research wave it triggered (and how it faded).",
 "Cardiovascular emergencies": "Chest pain, ACS, pulmonary embolism, arrhythmias, syncope and aortic catastrophes.",
 "ECG & cardiac diagnostics": "Reading the ECG better, from occlusion MI to AI-assisted interpretation.",
 "Stroke & neurology": "Time-critical brain emergencies: stroke, bleeds, seizures, headache and dizziness.",
 "Toxicology & substance use": "Poisonings, overdoses and addiction care that starts in the ED.",
 "Pain, analgesia & sedation": "Treating pain and distress well: ketamine, nerve blocks, sedation and opioid stewardship.",
 "Airway & critical care": "The sickest patients: intubation, oxygen, ventilation and shock.",
 "Point-of-care ultrasound": "Ultrasound at the bedside, done by the emergency physician.",
 "Diagnostic imaging": "When to scan and when not to: CT use, decision rules, radiation and contrast.",
 "Triage & risk prediction": "Sorting patients by urgency and predicting who will deteriorate.",
 "AI, digital health & telemedicine": "Machine learning, large language models, telehealth and digital tools in acute care.",
 "Pediatric EM": "Children are not small adults: fever, injuries, sedation, mental health and readiness.",
 "Geriatric EM": "Older adults in the ED: delirium, falls, frailty, medications and goals of care.",
 "Mental health & behavioral": "Psychiatric emergencies, suicide risk, agitation and boarding.",
 "Violence & safety": "Keeping patients and staff safe: violence, abuse and diagnostic error.",
 "Prehospital & EMS": "Care before the hospital: dispatch, paramedics, ambulances and helicopters.",
 "Disaster, global & environmental": "Mass casualties, war, global EM, heat and the wilderness.",
 "ED operations, crowding & flow": "How the department runs: crowding, boarding, waiting times and new care models.",
 "Education, training & simulation": "How emergency physicians learn: residency, simulation and digital education.",
 "Workforce, wellness & careers": "The people doing the work: burnout, diversity, staffing and shift work.",
 "Equity, social needs & policy": "Who gets what care: disparities, social needs, insurance and policy.",
 "Obstetric & gynecologic": "Pregnancy-related and gynecologic emergencies.",
 "Abdominal, GI & genitourinary": "Belly and urinary emergencies: appendicitis, stones, bleeding and torsion.",
 "Allergy, endocrine & metabolic": "Anaphylaxis, diabetic emergencies, electrolytes and kidney injury.",
 "Eye, ENT, dental & skin": "Smaller-territory emergencies: eyes, ears, teeth, wounds and skin.",
 "Hematology & oncology": "Bleeding, anticoagulant reversal, sickle cell disease and cancer emergencies.",
}
GROUPS = ["Acute conditions", "Interventions & diagnostics", "Populations & settings", "Health system & profession"]
GRP = {d: 0 for d in DESC}
for d in ["Pain, analgesia & sedation", "Airway & critical care", "Point-of-care ultrasound", "Diagnostic imaging", "Triage & risk prediction", "AI, digital health & telemedicine"]: GRP[d] = 1
for d in ["Pediatric EM", "Geriatric EM", "Prehospital & EMS", "Disaster, global & environmental", "Violence & safety"]: GRP[d] = 2
for d in ["ED operations, crowding & flow", "Education, training & simulation", "Workforce, wellness & careers", "Equity, social needs & policy"]: GRP[d] = 3
MOVER_DUPLICATES = {("Prehospital & EMS", "OHCA systems of care"), ("Triage & risk prediction", "Machine-learning prediction")}

RC = {k: (re.compile(a, re.I), re.compile(b, re.I)) for k, (a, b) in R.items()}
SUBC = {d: {k: re.compile(v, re.I) for k, v in s.items()} for d, s in SUB.items()}
PED_TEXT = re.compile(R["Pediatric EM"][0], re.I)
ADULT_MESH = re.compile(r"(?:^|; )(?:Adult|Aged|Middle Aged)(?:;|$)")

def classify(row):
    t = f"{row.title} {row.keywords}"; ab = row.abstract or ""
    mesh = [m.strip() for m in (row.mesh or "").split(";") if m.strip()]
    out = []
    for k, (rx, mx) in RC.items():
        if rx.search(t) or any(mx.search(m) for m in mesh): out.append(k); continue
        if k != "Pediatric EM" and len(rx.findall(ab)) >= 3: out.append(k)
    if row.journal == "Pediatric Emergency Care" and "Pediatric EM" not in out: out.append("Pediatric EM")
    if row.journal in ("Resuscitation", "Resuscitation Plus") and not out: out.append("Cardiac arrest & resuscitation")
    # paediatric only with paediatric words in title/keywords, or paediatric MeSH without adult MeSH
    if ("Pediatric EM" in out and row.journal != "Pediatric Emergency Care" and ADULT_MESH.search(row.mesh or "")
            and not PED_TEXT.search(t)):
        out.remove("Pediatric EM")
    return out

def design(row):
    pt = set(row.ptypes.split("; ")); mesh = row.mesh or ""; t = (row.title or "").lower(); ab = (row.abstract or "").lower()
    if "Randomized Controlled Trial" in pt or re.search(r"randomi[sz]ed (controlled |clinical )?trial", t): return "Randomized trial"
    if pt & {"Systematic Review", "Meta-Analysis"} or re.search(r"systematic review|meta-analys|scoping review", t): return "Systematic/scoping review"
    if "Case Reports" in pt or re.search(r"case report|a case of", t): return "Case report"
    if re.search(r"^(?:a |an )?(?:\d+-year-old|man|woman|boy|girl|infant|child|toddler|neonate|adolescent)\b.{0,60}(?:with|presenting)", t): return "Case report"
    if pt & {"Practice Guideline", "Guideline", "Consensus Development Conference"} or re.search(r"guideline|consensus|recommendation|delphi", t): return "Guideline/consensus"
    if re.search(r"qualitative|interview|focus group|thematic", t + " " + ab[:600]) or "Qualitative Research" in mesh: return "Qualitative"
    if re.search(r"Retrospective Studies", mesh) or re.search(r"retrospective", t + " " + ab[:800]): return "Retrospective observational"
    if re.search(r"Prospective Studies|Cohort Studies", mesh) or re.search(r"prospective", t + " " + ab[:800]): return "Prospective observational"
    if re.search(r"Cross-Sectional Studies|Surveys and Questionnaires", mesh) or re.search(r"survey|cross-sectional", t + " " + ab[:800]): return "Survey/cross-sectional"
    if "Review" in pt: return "Narrative review"
    if re.search(r"Diagnostic|Sensitivity and Specificity", mesh): return "Diagnostic accuracy"
    return "Other/unclassified"

def subtag(row):
    out = []; t = f"{row.title} {row.keywords}"; ab = row.abstract or ""
    for dom in row.domains:
        for lab, rx in SUBC.get(dom, {}).items():
            if rx.search(t) or len(rx.findall(ab)) >= 2: out.append(f"{dom}||{lab}")
    return out

# ---------------------------------------------------------------- OpenAlex: citations and author countries
def openalex_works(dois, cache_file=None):
    """{doi: {"c": cited_by_count, "countries": [ISO-2 of all authors' institutions], "lead": [first author's]}}"""
    if cache_file and os.path.exists(cache_file):
        return json.load(open(cache_file))
    out = {}
    for i in range(0, len(dois), 50):
        q = urllib.parse.urlencode({"filter": "doi:" + "|".join(dois[i:i + 50]), "per-page": 50,
                                    "select": "doi,cited_by_count,authorships", "mailto": "research-map@example.org"}, safe=":,|")
        d = {}
        for k in range(5):
            try:
                with urllib.request.urlopen("https://api.openalex.org/works?" + q, timeout=90) as r: d = json.load(r); break
            except Exception: time.sleep(3 * (k + 1))
        for w in d.get("results", []):
            if not w.get("doi"): continue
            au = w.get("authorships") or []
            out[w["doi"].replace("https://doi.org/", "").lower()] = {
                "c": w.get("cited_by_count") or 0,
                "countries": sorted({c for a in au for c in (a.get("countries") or [])}),
                "lead": sorted({c for a in au if a.get("author_position") == "first" for c in (a.get("countries") or [])})}
    if cache_file: json.dump(out, open(cache_file, "w"))
    return out

# ---------------------------------------------------------------- impact (year-normalised, inside this corpus)
IMPACT_YEARS = [2021, 2022, 2023, 2024, 2025]   # the last year is left out: too little time to be cited
NOT_ORIGINAL = {"Guideline/consensus", "Narrative review", "Systematic/scoping review", "Case report"}

def add_impact(D):
    """nc = citations / mean citations of the corpus articles of the same year;
    top10 = at or above the 90th percentile of its year. The _o columns repeat both
    among original research only (no guidelines, reviews or case reports)."""
    ok = D.year.isin(IMPACT_YEARS)
    for mask, sfx in ((ok, ""), (ok & ~D.design.isin(NOT_ORIGINAL), "_o")):
        D["nc" + sfx] = float("nan"); D["top10" + sfx] = False
        g = D[mask].groupby("year").cites
        D.loc[mask, "nc" + sfx] = D.loc[mask, "cites"] / g.transform("mean")
        D.loc[mask, "top10" + sfx] = D.loc[mask, "cites"] >= g.transform(lambda s: s.quantile(0.9))
    return D

def impact_stats(S):
    out = {}
    for sfx, key in (("", "all"), ("_o", "orig")):
        x = S[S["nc" + sfx].notna()]
        out[key] = ({"n": int(len(x)), "top10": round(100 * float(x["top10" + sfx].mean()), 1),
                     "mncs": round(float(x["nc" + sfx].mean()), 2), "median": float(x.cites.median())}
                    if len(x) else {"n": 0, "top10": None, "mncs": None, "median": None})
    return out

# ---------------------------------------------------------------- geography
COUNTRY_NAMES = {"KR": "South Korea", "TW": "Taiwan", "IR": "Iran", "RU": "Russia", "VN": "Vietnam", "TR": "Turkey",
                 "GB": "United Kingdom", "US": "United States", "CZ": "Czechia", "TZ": "Tanzania", "SY": "Syria",
                 "BO": "Bolivia", "VE": "Venezuela", "LA": "Laos", "MD": "Moldova", "PS": "Palestine", "CD": "DR Congo"}

def country_info(cc):
    try:
        import pycountry
        c = pycountry.countries.get(alpha_2=cc)
        if c: return COUNTRY_NAMES.get(cc, getattr(c, "common_name", c.name)), c.numeric
    except Exception: pass
    return COUNTRY_NAMES.get(cc, cc), None

def build_geo(D, order):
    """Full counting: a paper counts once for each country among its authors' institutions."""
    idx = {d: i for i, d in enumerate(order)}
    G = D[D.countries.str.len() > 0]
    rows = {}
    blank = lambda: {"n": 0, "lead": 0, "intl": 0, "by_year": [0] * len(YEARS), "dom": [0] * len(order)}
    for cs, lead, ds, y in zip(G.countries, G.lead, G.domains, G.year):
        for c in cs:
            r = rows.setdefault(c, blank())
            r["n"] += 1; r["intl"] += len(cs) > 1; r["by_year"][y - YEARS[0]] += 1
            for d in ds: r["dom"][idx[d]] += 1
        for c in lead: rows.setdefault(c, blank())["lead"] += 1
    countries = []
    for cc, r in sorted(rows.items(), key=lambda kv: -kv[1]["n"]):
        if r["n"] < 5: continue
        name, num = country_info(cc)
        countries.append({"cc": cc, "num": num, "name": name, "n": r["n"], "lead": r["lead"],
                          "intl": round(100 * r["intl"] / r["n"], 1), "by_year": r["by_year"], "dom": r["dom"]})
    dom_tot = [0] * len(order)
    for ds in G.domains:
        for d in ds: dom_tot[idx[d]] += 1
    return {"n": int(len(G)), "n_all": int(len(D)), "intl": round(100 * float((G.countries.str.len() > 1).mean()), 1),
            "order": order, "dom": dom_tot, "countries": countries}

# ---------------------------------------------------------------- galaxy: every article placed by text similarity
def primary_domain(row):
    """The tagged domain with the most rule matches (title and keywords count three times); ties go to the first in rule order."""
    best, score = None, -1
    t = f"{row.title} {row.keywords}"; ab = row.abstract or ""
    for dom in row.domains:
        rx = RC[dom][0]; sc = 3 * len(rx.findall(t)) + len(rx.findall(ab))
        if sc > score: best, score = dom, sc
    return best

def build_galaxy(D, outdir, order, labels_file=None, k_clusters=45):
    import numpy as np, umap
    from sklearn.feature_extraction.text import TfidfVectorizer
    from sklearn.decomposition import TruncatedSVD
    from sklearn.preprocessing import normalize
    from sklearn.cluster import KMeans
    D = D.reset_index(drop=True)
    text = (D.title + ". " + D.title + ". " + D.keywords.fillna("") + ". " + D.abstract.fillna("")).str.lower()
    vec = TfidfVectorizer(sublinear_tf=True, min_df=5, max_df=0.25, ngram_range=(1, 2), max_features=80000, stop_words="english")
    X = vec.fit_transform(text)
    Z = normalize(TruncatedSVD(120, random_state=0).fit_transform(X))
    xy = umap.UMAP(n_neighbors=25, min_dist=0.2, metric="cosine", random_state=42, compatibility_layout=True).fit_transform(Z)
    lo, hi = np.percentile(xy, 0.2, axis=0), np.percentile(xy, 99.8, axis=0)     # clip a few far outliers
    xy = np.clip(xy, lo, hi); span = float((hi - lo).max())
    q0 = np.round((xy - lo) / span * 10000).astype(int)
    km = KMeans(k_clusters, n_init=4, random_state=0).fit(q0)       # neighbourhoods are found before the cosmetic squeeze below
    # pull far-off islands towards the main cloud so the picture fills the screen:
    # distances from the centre beyond the 90th percentile shrink to 35% of their excess
    c = np.median(xy, axis=0); v = xy - c; r = np.hypot(v[:, 0], v[:, 1]); r90 = np.percentile(r, 90)
    f = np.where(r > r90, (r90 + (r - r90) * 0.35) / np.maximum(r, 1e-9), 1.0)
    xy2 = c + v * f[:, None]; lo2 = xy2.min(0); span2 = float((xy2.max(0) - lo2).max())
    q = np.round((xy2 - lo2) / span2 * 10000).astype(int)
    terms = vec.get_feature_names_out(); gmean = np.asarray(X.mean(0)).ravel()
    hand = json.load(open(labels_file)) if labels_file and os.path.exists(labels_file) else {}
    labels = []
    for c in range(k_clusters):
        ix = np.where(km.labels_ == c)[0]
        diff = np.asarray(X[ix].mean(0)).ravel() - gmean
        top = [terms[j] for j in diff.argsort()[::-1][:8]]
        cx, cy = np.median(q[ix], axis=0)
        labels.append({"x": int(cx), "y": int(cy), "n": int(len(ix)), "terms": top, "t": hand.get(str(c), {}).get("label") or top[0]})
    idx = {d: i for i, d in enumerate(order)}; jorder = sorted(D.journal.unique(), key=lambda j: ABBR.get(j, j))
    jidx = {j: i for i, j in enumerate(jorder)}; dsg = sorted(D.design.unique()); didx = {d: i for i, d in enumerate(dsg)}
    prim = D.apply(primary_domain, axis=1)
    out = {"domains": order, "journals": [ABBR.get(j, j) for j in jorder], "designs": dsg,
           "x": q[:, 0].tolist(), "y": q[:, 1].tolist(),
           "m": [sum(1 << idx[d] for d in ds) for ds in D.domains], "p": [idx[d] if isinstance(d, str) else -1 for d in prim],
           "yr": D.year.astype(int).tolist(), "c": D.cites.astype(int).tolist(), "j": [jidx[j] for j in D.journal],
           "g": [didx[d] for d in D.design], "id": D.pmid.astype(int).tolist(), "t": [t.rstrip(".") for t in D.title],
           "labels": [{k: v for k, v in l.items() if k != "terms"} for l in labels]}
    with open(os.path.join(outdir, "galaxy.json"), "w") as f: json.dump(out, f, separators=(",", ":"), ensure_ascii=False)
    return labels

# ---------------------------------------------------------------- outputs
def paper(r):
    return {"t": r.title.rstrip("."), "j": ABBR.get(r.journal, r.journal), "y": int(r.year), "c": int(r.cites),
            "u": ("https://doi.org/" + r.doi) if isinstance(r.doi, str) and r.doi else f"https://pubmed.ncbi.nlm.nih.gov/{r.pmid}/", "d": r.design}

def build_site(D, outdir, generated):
    Ny = D.groupby("year").size().reindex(YEARS).astype(int); N = len(D)
    top = lambda s, k: [paper(r) for r in s.sort_values("cites", ascending=False).head(k).itertuples()]
    cnt = pd.Series([x for ds in D.domains for x in ds]).value_counts()
    domains = []
    for dom, n in cnt.items():
        sub = D[D.domains.apply(lambda x: dom in x)]
        by = sub.groupby("year").size().reindex(YEARS, fill_value=0); share = (100 * by / Ny).round(2)
        nb = []
        for o, no in cnt.items():
            if o == dom: continue
            both = int(sub.domains.apply(lambda x: o in x).sum())
            if both: nb.append({"id": o, "n": both, "lift": round(both * N / (n * no), 2)})
        subs = []
        for lab in SUB.get(dom, {}):
            key = f"{dom}||{lab}"; ss = sub[sub.subs.apply(lambda x: key in x)]
            if len(ss) < 10: continue
            sby = ss.groupby("year").size().reindex(YEARS, fill_value=0)
            change = 1000 * (sby[[2025, 2026]].sum() / Ny[[2025, 2026]].sum() - sby[[2021, 2022]].sum() / Ny[[2021, 2022]].sum())
            subs.append({"name": lab, "n": int(len(ss)), "by_year": [int(v) for v in sby], "impact": impact_stats(ss),
                         "per1000": [round(1000 * v / Ny[y], 2) for y, v in zip(YEARS, sby)],
                         "share_in_domain": round(100 * len(ss) / n, 1), "change": round(float(change), 2),
                         "papers": top(ss, 5), "papers_o": top(ss[~ss.design.isin(NOT_ORIGINAL)], 4),
                         "recent": top(ss[ss.year >= 2025], 3), "designs": ss.design.value_counts().to_dict()})
        domains.append({"id": dom, "name": dom, "group": GRP[dom], "desc": DESC[dom], "n": int(n), "by_year": [int(v) for v in by],
                        "share": [float(v) for v in share], "change_pp": round(float(share[2026] - share[2021]), 1),
                        "designs": sub.design.value_counts().to_dict(), "impact": impact_stats(sub),
                        "journals": [{"j": ABBR.get(j, j), "n": int(v)} for j, v in sub.journal.value_counts().head(5).items()],
                        "neighbors": sorted(nb, key=lambda x: -x["n"])[:12], "subtopics": sorted(subs, key=lambda s: -s["n"]),
                        "papers": top(sub, 8), "papers_o": top(sub[~sub.design.isin(NOT_ORIGINAL)], 4), "recent": top(sub[sub.year >= 2025], 5)})
    pair = pd.Series([tuple(sorted(p)) for ds in D.domains for p in combinations(ds, 2)]).value_counts()
    edges = [{"a": a, "b": b, "n": int(v), "lift": round(v * N / (cnt[a] * cnt[b]), 2)} for (a, b), v in pair.items() if v >= 15]
    movers = sorted([{"domain": d["id"], "name": s["name"], "change": s["change"], "per1000": s["per1000"], "n": s["n"]}
                     for d in domains for s in d["subtopics"] if s["n"] >= 60 and (d["id"], s["name"]) not in MOVER_DUPLICATES],
                    key=lambda m: -m["change"])
    journals = []
    for j, g in D.groupby("journal"):
        c = pd.Series([x for ds in g.domains for x in ds]).value_counts()
        journals.append({"name": j, "abbr": ABBR.get(j, j), "n": int(len(g)), "top": [{"id": k, "share": round(100 * v / len(g), 1)} for k, v in c.head(4).items()]})
    meta = {"n": int(N), "n_tagged": int((D.domains.str.len() > 0).sum()), "journals": len(journals), "years": YEARS,
            "articles_by_year": [int(v) for v in Ny], "generated": generated, "n_subtopics": sum(len(d["subtopics"]) for d in domains), "groups": GROUPS,
            "impact": {"years": IMPACT_YEARS, "baseline": {k: v["top10"] for k, v in impact_stats(D).items()},
                       "n": {k: v["n"] for k, v in impact_stats(D).items()}}}
    out = {"meta": meta, "domains": domains, "edges": edges, "movers": {"up": movers[:10], "down": movers[::-1][:10]},
           "journals": sorted(journals, key=lambda x: -x["n"]), "geo": build_geo(D, [d["id"] for d in domains])}
    with open(os.path.join(outdir, "data.json"), "w") as f: json.dump(out, f, separators=(",", ":"), ensure_ascii=False)
    # open tables
    os.makedirs(os.path.join(outdir, "data"), exist_ok=True)
    art = D[["pmid", "doi", "title", "journal", "year", "design", "cites"]].copy()
    art["domains"] = D.domains.apply("; ".join); art["subtopics"] = D.subs.apply(lambda x: "; ".join(s.split("||")[1] for s in x))
    art["countries"] = D.countries.apply("; ".join); art["normalised_citations"] = D.nc.round(2); art["top10_of_year"] = D.top10
    art.to_csv(os.path.join(outdir, "data", "articles_tagged.csv"), index=False)
    json.dump({"domains": {k: {"text_rule": a, "mesh_rule": b} for k, (a, b) in R.items()}, "subtopics": SUB},
              open(os.path.join(outdir, "data", "taxonomy.json"), "w"), indent=1, ensure_ascii=False)
    return out

def run(cache, outdir, generated="2026-12-11", raw=None, openalex=None, galaxy=True):
    D = raw if raw is not None else harvest_all(cache)
    D = D[~D.ptypes.apply(lambda s: bool(set(s.split("; ")) & EXCL))].copy()
    D["year"] = D.year.clip(upper=YEARS[-1]).astype(int)  # issues dated next year but online now count in the last year
    D["domains"] = D.apply(classify, axis=1)
    D["design"] = D.apply(design, axis=1)
    D["subs"] = D.apply(subtag, axis=1)
    if openalex is None:
        openalex = openalex_works(D.doi.dropna().str.lower().unique().tolist(), os.path.join(cache, "openalex_works.json") if cache else None)
    rec = D.doi.apply(lambda d: openalex.get(d.lower(), {}) if isinstance(d, str) else {})
    D["cites"] = rec.apply(lambda r: r.get("c", 0)).astype(int)
    D["countries"] = rec.apply(lambda r: r.get("countries", [])); D["lead"] = rec.apply(lambda r: r.get("lead", []))
    D = add_impact(D)
    out = build_site(D, outdir, generated)
    labels = build_galaxy(D, outdir, [d["id"] for d in out["domains"]],
                          os.path.join(os.path.dirname(os.path.abspath(__file__)), "galaxy_labels.json")) if galaxy else None
    return D, out, labels

if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--cache", default=".cache"); ap.add_argument("--out", default="."); ap.add_argument("--no-galaxy", action="store_true")
    a = ap.parse_args(); os.makedirs(a.cache, exist_ok=True)
    D, out, _ = run(a.cache, a.out, galaxy=not a.no_galaxy)
    print(out["meta"])
