# Store Intelligence: from the merged code to daily use

The owner's steps in order. Each one ends with what you should see; go on only when you see it. Rules behind the
recording are in `docs/RECORDING_PILOT.md`, every server setting in `services/recorder/deploy/.env.example`.

| Step | What | Where |
| --- | --- | --- |
| 1 | Release the code | Your PC, Supabase, GitHub |
| 2 | Look at it with sample data (optional) | Your PC |
| 3 | Accounts and requests that take time | AWS, Hugging Face, your domain |
| 4 | Create the server | AWS CloudFormation |
| 5 | Point an address to it | Your domain |
| 6 | Start the programs and connect Supabase | The server, Supabase |
| 7 | Switch recording on | JewelOS > Store Intelligence > Settings |
| 8 | First recording and what to check on each tab | Your phone, JewelOS |
| 9 | Set up the salespeople's phones | Each phone |
| 10 | Change the models | The server |

```text
Phone (JewelOS app)  --audio, 2 seconds at a time-->  ingest  -->  S3 (private, encrypted, erased by age)
                                                        |  receipts
                                                        v
                                                 Supabase (jewelos-prod)  <--  JewelOS web pages
                                                        ^
             worker --> processor (Whisper + pyannote on the GPU): text and speakers
             analysis --> Bedrock (Claude) or Ollama on the server: review and score
```

AWS never gets a Supabase service key; Supabase never gets an AWS key. They share one password, `RECORDER_INGEST_SECRET`.

## 1. Release the code

Vercel publishes `main` by itself within minutes of a merge. Until the migration is applied, only Store Intelligence shows an
error; the rest of JewelOS is not affected.

1. After the merge, on the PC in the repository folder:

   ```powershell
   git switch main
   git pull --ff-only origin main
   supabase.cmd migration list --linked          # the project must be yimafxhuwgfhvzczqqdd
   supabase.cmd db push --linked --dry-run
   ```

   The dry run must end with `0650_store_intelligence_v2.sql`. On 2026-12-28 production was at 0647, so it also names 0648 and
   0649 (the client profile, #360 and #362). If it names anything else, stop.
2. Apply them and deploy the two functions:

   ```powershell
   supabase.cmd db push --linked
   supabase.cmd functions deploy recorder-ingest --use-api
   supabase.cmd functions deploy recorder-session --use-api
   ```

**You should see:** in JewelOS, Store Intelligence with the tabs Home, Customer chats, Device tracking, Action items,
Analytics and Settings, all empty.

Recording and analysis are already on in production (seen 2026-12-28: 69 people listed, 6 of them with the permission to
record). Nothing can be recorded before step 6, because the upload server does not exist yet. To keep people from trying,
turn **Recording on** off until step 7.

## 2. Look at it with sample data (optional)

On the PC with Docker Desktop, nothing reaches production:

```powershell
supabase.cmd start
supabase.cmd db reset                 # local only; never add --linked
# set the four variables from AGENTS.md "Local development", then:
pnpm.cmd seed:local
pnpm.cmd seed:store-intelligence
pnpm.cmd --filter web dev
```

Open <http://localhost:5173/sales-recording> as `admin@mkjewels.local`. **You should see** about 150 invented chats and
every page filled. There is no audio behind them.

## 3. Accounts and requests that take time

Do these on the first day; the GPU request can take a day or more.

1. **Consent.** Customer conversations are personal data under India's Digital Personal Data Protection Act, 2023. Settle,
   with your lawyer if you have one: the notice in the store, the sentence staff say before recording, how many days audio
   is kept, and what happens when a customer asks to delete a chat (Delete chat does it). Tell the staff who will be recorded.
2. **AWS account** at <https://aws.amazon.com>, in the company's name. Switch on MFA for the root user. In **Billing > Budgets**
   make a monthly budget with an e-mail alert.
3. **Region:** at the top right choose **Asia Pacific (Mumbai) ap-south-1**, and keep it for every step below.
4. **GPU quota:** **Service Quotas > AWS services > Amazon EC2 > Running On-Demand G and VT instances > Request increase**, to
   **8** (4 is the least that works; 8 lets a replacement start beside the old server). New accounts start at 0.
5. **Claude in Bedrock:** **Amazon Bedrock > Playgrounds > Chat**, choose **Anthropic > Claude Haiku 5.5** and send
   "hello". The first time it asks for a short form about your use (**Submit use case details**); try again 15 minutes after
   sending it. An answer means the account may use the model.
6. **Hugging Face** (free, for telling the speakers apart): make an account at <https://huggingface.co>. Open
   <https://huggingface.co/pyannote/speaker-diarization-3.1> and <https://huggingface.co/pyannote/segmentation-3.0> and accept
   the terms on **both**. Then **Settings > Access Tokens > Create**, type **Read**. Keep it in your password manager.
7. **An address** such as `rec.yourdomain.com` on a domain whose DNS you can edit.

## 4. Create the server

One GPU server runs everything. `services/recorder/deploy/aws.yaml` makes it, the private audio storage, the permissions
and the alarm.

1. **CloudFormation > Create stack > With new resources**. **Upload a template file**: `services/recorder/deploy/aws.yaml`.
2. Name `jewelos-recorder`. Fill in:
   - **Zone:** any. If the stack fails because the server type is not offered or has no capacity there, delete the stack and
     take another zone.
   - **E-mail for alarms:** yours.
   - **Server size:** `g4dn.xlarge` with Claude for the reviews; `g6.xlarge` or `g5.xlarge` if an open model will write them (step 10).
   - **Erase audio after:** 7 days, or up to 90. JewelOS erases text and reviews at the same age, so Analytics over four weeks
     needs 30. Use the same number in step 7.
   - **When the server runs:** `always` to begin with. `store` starts and stops it daily and about halves its cost.
3. **Next**, tick "I acknowledge that AWS CloudFormation might create IAM resources", **Submit**.

**You should see** `CREATE_COMPLETE`. Open **Outputs** and keep the page open. Confirm the alarm e-mail that AWS sends you.

If creation failed after the storage was made, delete the bucket `jewelos-recorder-audio-<account>` before trying again: a
deleted stack keeps it on purpose.

## 5. Point an address to it

At your domain's DNS add: type **A**, name `rec`, value = the output **Address**.

```powershell
nslookup rec.yourdomain.com
```

**You should see** the same address. The server cannot get its certificate before this works.

## 6. Start the programs and connect Supabase

1. Open the output **Connect**, choose **Session Manager**, **Connect**. A black window opens; no password is needed.
2. Run:

   ```bash
   cd /opt/jewelos/app/services/recorder/deploy
   sudo bash setup.sh
   ```

   If the folder is not there yet, wait two minutes: the server is still fetching the code.
3. It asks for the address (`rec.yourdomain.com`), JewelOS, the Supabase function (press Enter for both) and the Hugging Face
   token (it stays invisible while you paste). Then it builds and starts the programs.
4. It prints four lines. Copy them to **Supabase > jewelos-prod > Edge Functions > Secrets**, then press Enter.
5. It checks every part:

   ```text
   OK      JewelOS (Supabase)
   OK      Audio storage: write and read
   OK      Speech to text: large-v3, speakers on
   OK      Audio storage: erase
   OK      Review and score: in.anthropic.claude-haiku-5-5
   ```

   A line with NOT OK says what to do. On the first day "Speech to text" is usually still downloading its models. Wait ten
   minutes and check again:

   ```bash
   sudo docker compose run --rm analysis python check.py
   ```

6. From the PC: `curl.exe https://rec.yourdomain.com/readyz` **should answer** `{"status":"ready"}`.

## 7. Switch recording on

In JewelOS as Super Admin:

1. **Settings > Open permission management > Users**: give each person who will record **Open Store Intelligence** and **Record
   sales conversations**. Nobody has the second one by default. For the first test, only yourself. Managers can already
   review their own store. **Delete a recorded conversation** and **Download recorded audio** belong to the Super Admin only,
   until you give them to someone.
2. **Store Intelligence > Settings > Recording > Change**: **Recording on**, tick only the people and stores that start (the list
   already has 69 names; take out those who should not record yet), **Keep audio for
   (days)** = the number from step 4, **Save**.
3. **Sales score settings**: **New SOP version**, choose the clauses file, **Save draft SOP**, read it, **Approve**. Without an
   approved SOP the reviews still work but make no SOP findings. A Super Admin may approve their own draft; anyone else
   needs a second person.
4. The same place: the analysis must say **on**; press **Turn analysis on** if it does not.
5. **Average sale**: a typical bill in ₹, if you want estimated sales in Analytics.

## 8. First recording and what to check on each tab

Two people, two minutes, on a phone with the JewelOS app (version 1.0.28 or newer) or in Chrome on a laptop. One plays
the customer. Talk normally in Hindi, English or both, and say things the review should find:

> Staff: greet, give your name, offer water. Customer: a bridal necklace for my daughter, the wedding is in February.
> Staff: ask the budget. Customer: around four lakh, but your making charges are high. Staff: explain them. Customer:
> another jeweller quoted less; do you take old gold? I will come back on Sunday with my husband.

1. **Home > Start conversation**, tick the consent box, start. Lock the phone for a minute in the middle. **Finish**.
   It must say **Saved**.
2. **Home** or **Customer chats** shows it as being prepared, then ready. A two-minute chat takes a few minutes.
3. Open it and check:

| Where | What should be there |
| --- | --- |
| Top | A title of what it was about, the outcome **Follow up** marked "AI suggestion", a score |
| Customer, Product interest | The wedding, the daughter, the necklace, about four lakh, the other jeweller |
| Salesperson | Stars per area; notes under To improve that quote what was said. Press a quote: that moment plays |
| Overview, Transcript | The right words, and Salesperson and Customer the right way round |
| Next actions | Something like "Call before Sunday". Press **Assign**: a task appears in Tasks |
| Outcome | Change it to **Converted**, then back. Yours stays |
| Waiting for your review | **Approve**. Only now can the salesperson read the review in their own login |
| Action items, Device tracking | The next action; your phone with its recorded time |
| Analytics, Today | One chat. Most figures say "Too few" until there are five |
| Bin at the top | Delete a test chat: it leaves every list, and its audio is erased within minutes |

4. If the speakers are the wrong way round or "Unknown", put the phone nearer to the salesperson: the voice nearest to the
   phone is taken as the salesperson. A manager can correct it with **Correct transcript**.
5. Then make one test of 20 to 30 minutes with the phone locked the whole time before using it with customers.

## 9. Set up the salespeople's phones

1. JewelOS app 1.0.28 or newer, signed in as that person.
2. Android **Settings > Apps > JewelOS**: Microphone **While using the app**, Notifications **Allow**, Battery **Unrestricted**.
3. Xiaomi, Redmi, POCO, Vivo, iQOO: also **Autostart** on. Oppo, Realme, OnePlus: **Allow background activity**. Samsung: add
   JewelOS to **Never sleeping apps**.
4. Keep 1 GB free. Store Wi-Fi or mobile data; an hour of audio is about 115 MB. Without internet about 35 minutes wait on the
   phone; after that recording stops and has to be resumed.
5. A two-minute test with the screen locked. Name the phone in **Device tracking**, for example "Counter 2 phone".

Start with one store and two or three people for a week. Then add people in **Settings > Recording > Change**.

Do not force-stop the app, sign out or update it during a chat. A phone call pauses the recording; open JewelOS and press
Resume.

## 10. Change the models

On the server (step 6.1):

```bash
cd /opt/jewelos/app/services/recorder/deploy
sudo nano .env            # change the lines, Ctrl+O, Enter, Ctrl+X
sudo bash setup.sh        # starts the change and checks it
```

| You want | Lines in `.env` |
| --- | --- |
| Better reviews | `RECORDER_ANALYZER_MODEL=in.anthropic.claude-sonnet-5-6` |
| Another Bedrock model | `RECORDER_ANALYZER_MODEL=` its model id in Mumbai, or a profile id that starts with `in.`. Others are refused on purpose, so that chats stay in India |
| A second model when the first fails | the three `RECORDER_ANALYZER_FALLBACK_` lines. Its reviews always wait for a manager |
| An open model instead of Claude | `COMPOSE_PROFILES=ollama`, `RECORDER_ANALYZER_KIND=ollama`, `RECORDER_ANALYZER_URL=http://ollama:11434`, `RECORDER_ANALYZER_HOSTS=ollama`, `RECORDER_ANALYZER_MODEL=qwen3:8b`, `RECORDER_ANALYZER_THINK=false`, `RECORDER_ANALYZER_EFFORT=` empty. Needs `g6.xlarge` or `g5.xlarge` |
| Faster speech to text | `PROCESSOR_WHISPER_MODEL=large-v3-turbo` |
| The model of the old app | `PROCESSOR_ENGINE=indic_conformer`, `PROCESSOR_LANGUAGE=hi`. One language only, and it cannot mark unclear words |
| Gujarati or Marathi too | `PROCESSOR_LANGUAGES=hi,en,gu,mr`, after a test |
| English beside every line | `PROCESSOR_TRANSLATE=true`; about twice the work |
| Text during the chat | `RECORDER_LIVE_TEXT=true`; finished chats then wait longer |

New chats use the new model. For an old one press **Score again**. To judge a model, score the same five chats with both and
compare the notes. **Settings > Processing** shows which model wrote how many reviews.

The prompt is `services/recorder/prompts.py` (raise `PROMPT_VERSION` with a change), the areas and weights are in
**Sales score settings > New rubric version**.

## 11. Look after it

- **Every week:** **Settings > Processing**. "Waiting" should fall to 0 and "Failed, 7 days" stay near 0.
- **The alarm e-mail** means the server has a problem. EC2 > the server > **Instance state > Reboot**. Phones keep their audio.
- **Newer code** (after a merge that touches `services/`):

  ```bash
  cd /opt/jewelos/app && sudo git pull && cd services/recorder/deploy && sudo bash setup.sh
  ```

- **Logs:** `sudo docker compose ps` and `sudo docker compose logs --tail 50 worker` (or `ingest`, `analysis`, `processor`, `caddy`).
  They hold codes, never words or audio.
- **Changing the stack** (size, days, hours): **CloudFormation > Update**, same template. AWS may put a new server in place of the
  old one. Connect again and run `setup.sh`: it restores the settings from AWS Parameter Store. Audio and texts are not on the server.
- **Keep audio for** in JewelOS and the days in the stack must be the same number.

| What you see | What to do |
| --- | --- |
| "Recording is switched off for the business." | Step 7.2 |
| No **Start conversation** | The person lacks **Record sales conversations** or is not ticked in step 7.2 |
| It stays on Saving | No internet, or `readyz` does not answer. Keep JewelOS open; **Retry upload** |
| It stays in "Being prepared" | `sudo docker compose logs --tail 50 worker` and the check of step 6.5 |
| Text but no review | **Turn analysis on**; under 25 words there is none |
| `readyz` answers `unavailable` | Run the check. Afterwards look at "Failed, 7 days" in Settings |
| No certificate for the address | Step 5; then `sudo docker compose restart caddy` |

## 12. What it costs

Mumbai list prices checked in December 2026, without tax. Confirm them in the AWS Pricing Calculator.

| Item | A month |
| --- | --- |
| `g4dn.xlarge`, always on ($0.579 an hour) | about $423 |
| `g4dn.xlarge`, 13 hours a day | about $229 |
| `g6.xlarge` ($0.966) / `g5.xlarge` ($1.208), always on | about $705 / $882 |
| Disk, address, key, alarm, storage of the audio | roughly $20 to $30 |
| Claude Haiku 5.5, 1,000 chats | about $3 |
| Claude Sonnet 5.6 instead, 1,000 chats | about $66 |

The model figures assume 15,000 tokens read and 3,000 written for a half-hour chat, and the 10% that models kept in India cost more.

## 13. Switch off or go back

- **Stop recording:** Settings > Recording > Change, **Recording on** off. Running recordings are refused within a minute of
  audio. Everything saved stays.
- **Stop the reviews:** **Turn analysis off**.
- **Cut the server off:** delete `RECORDER_INGEST_SECRET` in Supabase.
- **Undo the screens:** revert the merge commit on `main`. Migration 0650 stays; it only adds, and corrections go in a new migration.
- **Stop paying:** EC2 > stop the server, or delete the stack. The audio bucket and its key stay until you empty and delete them.

## 14. Not built

- The link from a chat to the client's profile. It needs a decision first: chats are erased after at most 90 days, so a
  profile can keep the summary, products, budget and outcome longer only if the consent says so.
- Training video: the lesson still shows the old tabs and has to be recorded again (`docs/TRAINING_VIDEOS.md`).
- Age and gender of customers are never guessed.
