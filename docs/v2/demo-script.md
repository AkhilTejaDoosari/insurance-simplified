# Two-minute demo

Before you start: open the home page. Locally that is http://127.0.0.1:3333 after
`bash scripts/run-local.sh`. The sample is already read, so nothing here waits for AI or costs
anything.

**0:00 · The problem.** "Every fall, people pick a health plan at work from PDFs like these. The
answers are in there, but they're hard to find and hard to trust. This app reads them and proves
each answer."

**0:15 · Sample plan.** Click **Try a sample plan**. "These are two real, public plans from the
same employer: the State Health Plan's Savings Plan and Standard Plan. No upload needed."

**0:30 · Comparison.** Scroll to **Deductible**.
- Savings Plan: **$4,000** individual, $8,000 family.
- Standard Plan: **$515** individual, $1,030 family.

"One plan makes you pay nearly eight times more before it starts paying. That's the number people
need at open enrollment, and it's the one buried in the PDF."

**0:55 · Click a value, see the proof.** Under $515, click **See it in the PDF · Page 1**. The
original page opens with a box around "$515 individual $1,030 family". "This isn't the app's
summary. It's the insurer's own page."

**1:15 · What it does when it isn't sure.** Close the PDF. Scroll to **ER visit**. The Standard
Plan says **Couldn't confirm** and gives the page. "The page prints two amounts in one box,
$193 and then 20%. The app shows you the words and the page. It won't pick one and sound sure."

**1:35 · Accuracy page.** Click **How accurate is this?** at the top. "On 17 of these documents
it confirmed about 70% of the values, and in three fresh runs none of the values we
checked was wrong. An AI reads, a second AI from another company checks the meaning, and code
proves the value against the page."

**1:55 · Close.** "It would rather say 'I couldn't confirm this' than be wrong about your health
plan."

## If someone asks

- **"Most you pay in a year" says "Differs", but the numbers match.** Known flaw: one PDF ends the
  sentence with a full stop and the other doesn't. Both print $3,000 individual in network.
- **Two gauges show "—".** The match score needs one amount per value. These plans print
  individual and family amounts together, so the app doesn't guess which one is yours.
- **Is it always right?** No promise. 0 wrong were found among the 454 values in our answer keys,
  on documents also used while building the app. No blind test has been run.
- **Student and travel plans?** They open, labelled experimental.
- **Can I upload my own?** Yes. An SBC takes about two to three minutes with AI checks on. With
  them off, almost everything says "Couldn't confirm".
