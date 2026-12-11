# The shape of emergency medicine research, 2021–2026

An interactive site about what 22 core emergency medicine journals have published since January 2021: about 25,000 research articles, reviews, guidelines and case reports, sorted into 29 research domains and 160 subtopics.

Live: https://em-knowledge-graph.vercel.app

## The views

| Tab | What it shows |
| --- | --- |
| **Map** | Domains as circles. Click one and it opens into its subtopics, with trend, study designs and most-cited papers. Press play to watch 2021 to 2026. |
| **Galaxy** | Every paper as a dot, placed by the similarity of its words. Zoom to read titles, light up a domain, a year or any word in a title. |
| **Trends** | Rising and fading subtopics, each domain's share per year, and what each journal publishes. |
| **Impact** | How often a topic's papers reach the most-cited tenth of their year, against how many papers it has. |
| **World** | Where the papers come from, and which countries specialise in which domain. |

Every state has its own link, for example `#/map/Cardiac%20arrest%20%26%20resuscitation?y=2023` or `#/galaxy?q=ketamine`.

## What's in the repo

| Path | What it is |
| --- | --- |
| `index.html`, `style.css`, `js/` | The static site (plain JavaScript + D3 v7, no build step) |
| `data.json` | Aggregated data for Map, Trends, Impact and World |
| `galaxy.json` | Position, year, journal, citations and title of every paper |
| `data/articles_tagged.csv` | Every article with PMID, DOI, journal, year, study design, citations, author countries, domains and subtopics |
| `data/taxonomy.json` | The exact keyword and MeSH rules behind every domain and subtopic |
| `pipeline/em_map_pipeline.py` | The full pipeline that produces all of the above |
| `pipeline/galaxy_labels.json` | The hand-written neighbourhood names of the Galaxy, next to the words they were written from |

## Method in brief

1. **Corpus.** PubMed records (ISSN search) for Ann Emerg Med, Acad Emerg Med, EMJ, AJEM, J Emerg Med, Eur J Emerg Med, Resuscitation, Resuscitation Plus, SJTREM, WestJEM, CJEM, EMA, Prehosp Emerg Care, JACEP Open, Intern Emerg Med, BMC Emerg Med, Pediatr Emerg Care, AEM Educ Train, World J Emerg Med, CEEM, Prehosp Disaster Med and Emergencias, with publication dates from 2021-01-01 to 2026-12-11. Letters, comments, editorials, news, errata and similar items are removed.
2. **Domains and subtopics.** Transparent rules: a domain is assigned when its terms appear in the title or author keywords, a matching MeSH heading is present, or the terms appear three or more times in the abstract. Subtopics use the title, keywords and abstract inside each domain. An article can belong to several domains; pairs of domains on the same articles form the lines of the map (*lift* = shared × all ÷ (A × B)).
3. **Study design.** From PubMed publication types, MeSH study-type headings and wording in the title and abstract.
4. **Citations and countries.** OpenAlex, matched by DOI: `cited_by_count` and the countries of all authors' institutions.
5. **Impact.** For 2021–2025 papers: the share of a topic's papers at or above the 90th percentile of citations of their publication year within this corpus, and the mean of citations divided by the same-year mean. Both are also computed on original research only (no guidelines, reviews or case reports).
6. **World.** Full counting: a paper counts once for each country among its authors. Specialisation = a country's share of papers in a domain ÷ the share among all papers with a known country. Shown for countries with at least 100 papers.
7. **Galaxy.** TF-IDF of title, keywords and abstract → truncated SVD (120 dimensions) → UMAP (cosine, 25 neighbours, fixed seed). The layout does not use the topic rules. Far-off islands are pulled towards the main cloud so the picture fills the screen. 45 k-means clusters of the layout were named by hand from their most distinctive words.

Run it again with `python pipeline/em_map_pipeline.py --out .` (Python 3.10+, pandas, scikit-learn, umap-learn; pycountry for country names; internet access to PubMed and OpenAlex).

## Caveats

Rule-based tagging is reproducible but imperfect: some articles are missed, a few are mislabelled, and about 8% carry no domain, mostly image quizzes and opinion pieces. Trends partly reflect how much each journal publishes: Pediatric Emergency Care, for example, published about half as many articles from 2023 onward. Citation indicators compare papers only with other papers in these 22 journals. In the Galaxy, only short distances mean something.

Data: PubMed (U.S. National Library of Medicine) and OpenAlex (CC0).
