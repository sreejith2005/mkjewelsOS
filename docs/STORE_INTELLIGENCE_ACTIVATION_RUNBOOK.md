# Store Intelligence: from the merged code to daily use

The owner's steps in order. Each one ends with what you should see; go on only when you see it. Rules behind the
recording are in `docs/RECORDING_PILOT.md`, every server setting in `services/recorder/deploy/.env.example`.

| Step | What | Where |
| --- | --- | --- |
| 1 | Release the code | Your PC, Supabase, GitHub |
| 2 | Look at it with sample data (optional) | Your PC |
| 3 | Accounts and requests that take time | Sarvam, AWS |
| 4 | Create the server | AWS CloudFormation |
| 5 | Point an address to it | GoDaddy |
| 6 | Start the programs and connect Supabase | The server, Supabase |
| 7 | Switch recording on | JewelOS > Store Intelligence > Settings |
| 8 | First recording and what to check on each tab | Your phone, JewelOS |
| 8a | Follow chats live and get alerts | The server, JewelOS, the managers' phones |
| 9 | Show it | A laptop and a phone |
| 10 | Set up the salespeople's phones | Each phone |
| 11 | Change the models | The server |

```text
Phone (JewelOS app)  --audio, 2 seconds at a time-->  ingest  -->  S3 (private, encrypted, erased by age)
                                                        |  receipts
                                                        v
                                                 Supabase (jewelos-prod)  <--  JewelOS web pages
                                                        ^                 -->  alerts on phones and browsers
             live ----> Sarvam or Soniox: text while the chat goes on
                    --> Bedrock (Mumbai): English, names, and whether a manager should come now
             worker --> speech --> Sarvam (India): text and speakers
                    --> Bedrock (Mumbai): Roman letters, English, who is the salesperson
             analysis --> Bedrock (Mumbai): review and score
```

AWS never gets a Supabase service key; Supabase never gets an AWS key. They share one password, `RECORDER_INGEST_SECRET`.

**Languages** (owner, 2026-12-31): English, Hindi and the two mixed come first, then Gujarati and Sindhi. Sarvam finds the language
by itself; nothing has to be set.

**Why Sarvam and not a model on our own GPU** (checked December 2026). On an independent Hindi test (IISc and ARTPARK, Vaani
Benchmark V1.0, https://arxiv.org/pdf/2606.21408) it is about as accurate as the best (19.5 wrong words in 100), Whisper large-v3 is
the weakest (32.8) and loses most in noise. On spontaneous phone talk (IIT Madras and Josh Talks, Voice of India,
https://arxiv.org/html/2604.19151v1) Sarvam is best in Hindi (5.0) and Gujarati (12.8); GPT-4o Transcribe has 33.9 and 98.2. For Sindhi only one
test exists (https://arxiv.org/pdf/2607.23808, partly by Sarvam): 44 mistakes in words and speakers together, against 75 and more for the others, so Sindhi will be
rough. It writes Hindi and English as they were mixed, tells the voices apart in the same step
and needs no GPU server (about $423 a month always on). The other choice stays one setting away: `indic_conformer` on a GPU server, where the
audio never leaves AWS (step 11).

## 1. Release the code

Database and functions are done: on 2026-12-29 production has migration 0650 (its ledger is at 0661), and `recorder-ingest` there is
the same as in the repository. The Sarvam change touches only the server's programs: no migration, no function, no web page. Get the newest files on the PC:

```powershell
git switch main
git pull --ff-only origin main
```

For a later migration: `supabase.cmd migration list --linked`, `supabase.cmd db push --linked --dry-run`, read it, then without `--dry-run`.

**You should see:** in JewelOS, Store Intelligence with the tabs Overview, Live, Chats, Follow-ups, Team, Reports,
Devices and Settings, all empty.

Recording and analysis are already on in production (69 people listed). Nothing can be recorded before step 6, because the
upload server does not exist yet. To keep people from trying, turn **Recording on** off until step 7.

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

1. **Consent.** Customer conversations are personal data under India's Digital Personal Data Protection Act, 2023. Settle,
   with your lawyer if you have one: the notice in the store, the sentence staff say before recording, how many days audio
   is kept, and what happens when a customer asks to delete a chat (Delete chat does it). The notice must name Sarvam AI and
   Amazon Web Services as the companies that process the recording. Tell the staff who will be recorded.
2. **Sarvam** at <https://dashboard.sarvam.ai>, in the company's name, with an e-mail the company keeps. You must be the **Owner**.
   1. **Settings > Organisation > General: Model training** off.
   2. **Settings > Workspace > Data policy:** **No retention** for Model APIs. Without a choice Sarvam keeps data for ever.
   3. **Settings > Billing > Add credits.** ₹1,000 is about 28 hours of conversation. Look at the balance every week.
   4. **API Keys:** open <https://dashboard.sarvam.ai/key-management>, make one named `jewelos-recorder` and copy it at once: it is
      shown only then. It begins with `sk_`. A key that begins with `sk_samvaad` is one of Voice Agents (Settings > API Key there) and does not work here. Keep it in your password manager; never send it in a chat.
   5. Write to `support@sarvam.ai`: "We send store conversations to the speech-to-text Batch API. Please confirm in writing that audio and
      text are processed only in India, are not used for training, and are deleted after each job, and send your data processing
      agreement." Their website says so, their public privacy policy is less clear. Wait for the answer before real customers;
      tests among yourselves need not wait.
3. **AWS account:** the company's existing one. Switch on MFA for the root user. In **Billing > Budgets** make a monthly budget of $60
   with an e-mail alert.
4. **Region:** at the top right choose **Asia Pacific (Mumbai) ap-south-1**, and keep it for every step below.
5. **The language model** (Roman letters, English, reviews): **Amazon Bedrock > Workbench**, choose **OpenAI > gpt-oss-120b** and send
   "hello". An answer means the account may use it. It is OpenAI's open model, runs in Mumbai and needs no form.
   Tested in the owner's account on 2026-12-31: gpt-oss-120b and Claude Haiku 4.5 answer, and wrote a Hindi, a Gujarati and a Sindhi line equally well.
   Claude Haiku 5.5 was the first choice, but on 2026-12-31 AWS refused it for this account ("is not available for this account"):
   AWS opens the newest Claude models account by account, through AWS Sales. Ask for `anthropic.claude-haiku-5-5` in ap-south-1 there if you
   want it; nothing waits for it.

Only for speech to text on your own GPU: **Service Quotas > Amazon EC2 > Running On-Demand G and VT instances**, at least **4**; and a free
Hugging Face account that has accepted the terms of <https://huggingface.co/pyannote/speaker-diarization-3.1> and
<https://huggingface.co/pyannote/segmentation-3.0>, with a **Read** token.

## 4. Create the server

One small server runs everything, always on. `services/recorder/deploy/aws.yaml` makes it, the private audio storage, the permissions
and the alarm. The earlier test servers are not used (step 15).

1. **CloudFormation > Create stack > With new resources**. **Upload a template file**: `services/recorder/deploy/aws.yaml`.
2. Name `jewelos-recorder`. Fill in:
   - **Zone:** `ap-south-1a`.
   - **E-mail for alarms:** yours.
   - **Server size:** `t3.small`.
   - **Erase audio after:** 7 days, or up to 90. JewelOS erases text and reviews at the same age, so Reports over four weeks
     needs 30. Use the same number in step 7.
   - Leave the rest.
3. **Next**, tick "I acknowledge that AWS CloudFormation might create IAM resources", **Submit**.

**You should see** `CREATE_COMPLETE` after about five minutes. Open **Outputs** and keep the page open. Confirm the alarm e-mail that AWS sends you.

If creation failed after the storage was made, delete the bucket `jewelos-recorder-audio-<account>` before trying again: a
deleted stack keeps it on purpose.

## 5. Point an address to it

GoDaddy > **My Products** > `mkjewels.net` > **DNS** > **Add New Record**: type **A**, name `rec`, value = the output **Address**, TTL
**½ hour**, **Save**. Change nothing else there: `app` and the website stay as they are.

```powershell
nslookup rec.mkjewels.net
```

**You should see** the same address. The server cannot get its certificate before this works.

## 6. Start the programs and connect Supabase

1. Open the output **Connect**, choose **Session Manager**, **Connect**. A black window opens; no password is needed.
2. Run:

   ```bash
   sudo cloud-init status --wait
   ```

   and, only after `status: done`,

   ```bash
   cd /opt/jewelos/app/services/recorder/deploy && sudo bash setup.sh
   ```

   One line at a time: `sudo` swallows lines that are pasted after it. The first line waits until the server has installed its programs.
3. It asks for the address of this server: `rec.mkjewels.net`. Then only press Enter for the addresses of JewelOS (not `rec...` here: these are where
   people open the app), the Supabase function and `sarvam`. Paste the Sarvam key once; it stays invisible, and
   the script asks Sarvam at once whether it knows it. An answer that cannot be right is asked
   again, also a saved one. For a saved Sarvam key that is refused, Enter leaves the key for later and the rest is updated. Then it builds and starts the programs. If it stops, run the same line again: it asks only what is missing.
4. It prints four lines. Copy all four to **Supabase > jewelos-prod > Edge Functions > Secrets**, then press Enter. Two of them differ only at the start:
   `RECORDER_UPLOAD_URL` begins with `https://`, `RECORDER_STREAM_URL` with `wss://`. The check in the next point cannot see these two; **Start recording**
   says so when one is wrong.
5. It checks every part:

   ```text
   OK      JewelOS (Supabase)
   OK      Audio storage: write and read
   OK      Speech to text: saaras:v4, speakers on
   OK      Audio storage: erase
   OK      English and who is who: salesperson and customer told apart (and five lines in Hindi, Gujarati, Marathi and Sindhi with their English)
   OK      Review and score: openai.gpt-oss-120b-1:0
   ```

   With live text (step 8a) two more lines follow: **Live text** and **Live English and alerts**, with the alert the model made of three test lines.
   A line with NOT OK says what to do. Check again at any time:

   ```bash
   sudo docker compose run --rm live python check.py      # "analysis" instead of "live" when live text is off
   ```

   If speech to text fails only with **No retention**, set Sarvam's Data policy to **1 day** and check again.
6. From the PC: `curl.exe https://rec.mkjewels.net/readyz` **should answer** `{"status":"ready"}`.

## 7. Switch recording on

In JewelOS as Super Admin:

1. **Settings > Open permission management > Users**: give each person who will record **Open Store Intelligence** and **Record
   sales conversations**. Nobody has the second one by default. For the first test, only yourself. Managers can already
   review their own store. **Delete a recorded conversation** and **Download recorded audio** belong to the Super Admin only,
   until you give them to someone.
2. **Store Intelligence > Settings > Recording > Change**: **Recording on**, tick only the people and stores that start (the list
   already has 69 names; take out those who should not record yet), **Keep audio for
   (days)** = the number from step 4, **Save**.
3. **SOP**: make the checklist from the documents in Ask Kiara (step 17). Until then the list JewelOS came with is used.
4. **Settings > Processing**: press **Turn reviews on** if it shows that.
5. **Average sale**: a typical bill in ₹, if you want estimated sales in Reports.

## 8. First recording and what to check on each tab

Two people, two minutes, on a phone with the JewelOS app (version 1.0.28 or newer) or in Chrome on a laptop. One plays
the customer. Talk normally in Hindi, English or both, and say things the review should find:

> Staff: greet, give your name, offer water. Customer: a bridal necklace for my daughter, the wedding is in February.
> Staff: ask the budget. Customer: around four lakh, but your making charges are high. Staff: explain them. Customer:
> another jeweller quoted less; do you take old gold? I will come back on Sunday with my husband.

1. **Home > Start conversation**, tick the consent box, start. Lock the phone for a minute in the middle. **Finish and save**.
   It must say **Saved**.
2. **Overview** or **Chats** shows it as being prepared, then ready. Note how long it takes: you need the number for step 9.
3. Open it and check:

| Where | What should be there |
| --- | --- |
| Top | A title of what it was about, the outcome **Follow up** marked "AI suggestion", a score |
| Customer, Product interest | The wedding, the daughter, the necklace, about four lakh, the other jeweller |
| Salesperson | Stars per area; notes under To improve that quote what was said. Press a quote: that moment plays |
| Transcript | Every line in **English**, with its language beside the name when it was another one. **Original**: the words as spoken, with Roman letters below. **Salesperson** in gold and **Customer** in green, the right way round |
| Overview | Who spoke how much, and **Cost of this chat** (for people with the analytics of every branch) |
| Next actions | Something like "Call before Sunday". Press **Assign**: a task appears in Tasks |
| Outcome | Change it to **Converted**, then back. Yours stays |
| Waiting for your review | **Approve**. Only now can the salesperson read the review in their own login |
| Follow-ups, Devices | The next action; your phone with its recorded time |
| Reports, Today | One chat. Most figures say "Too few" until there are five |
| Bin at the top | Delete a test chat: it leaves every list, and its audio is erased within minutes |

4. If the names are the wrong way round, press **Wrong names?** and choose the salesperson's voice. If lines say "Voice 1" and "Voice 2", answer
   **Who is the salesperson?** once. Both name every line and have the review written again. What is said decides first, then which voice is nearer to the phone.
5. Then make one test of 20 to 30 minutes with the phone locked the whole time before using it with customers.

Then one short chat each in Marathi, Gujarati and Sindhi, and one that changes between Hindi and Gujarati. Compare **Original** with what was said, and
**English** with what was meant. Which script Sarvam writes Sindhi in, and how it handles a change of language within one chat, is not documented.

## 8a. Follow chats live and get alerts

Managers and Directors read a chat a few seconds after it is said, and their phone tells them when a sale is about to be lost, so that somebody
can go over while the customer is still there. Everything is off until it is switched on here.

**How it works.** The server turns the audio into text while it arrives. A language model puts it into English, says who is speaking, and looks
for ten things: the customer may leave without buying, a price worry is not answered, the customer wants the manager, the customer is not treated
well, a wrong or risky promise, a chance to sell more is missed, the customer compares with another shop, a high-value customer,
the salesperson could not answer, the person who decides is left out (this one only on the page, unless you choose the phone too). Plain words of trouble, such as "बहुत महंगा है", make an alert at once; the model then confirms it or takes it back. Words that only sound
like trouble are looked at within seconds, everything else within a minute (within 15 seconds while somebody is watching). At most one alert in ten seconds,
one of a kind in ten minutes and eight in an hour.

1. **The speech service.** On the server, as in step 12 "Newer code"; `setup.sh` asks once: **Live text while a chat goes on**. Later: `sudo bash setup.sh live`.

   | Answer | What it is | Price of an hour of talk |
   | --- | --- | --- |
   | `sarvam` | The Sarvam key you have. Knows Sindhi. Cannot tell voices apart: who is speaking is decided from the words | ₹29.40 |
   | `soniox` | Needs an account at console.soniox.com. Tells the voices apart. Hindi, Marathi, Gujarati, English, Urdu, Punjabi; **no Sindhi** | ₹11.40 |
   | `both` | Soniox tells the voices apart, Sarvam writes the words. Needs both keys. Sarvam understands Indian customers better, Soniox knows who is speaking. Soniox's own words are used only where Sarvam gives none | ₹41 |
   | `off` | No live text | 0 |

   For Soniox: make an account, ask for **India** under **Security & compliance > Region access**, wait for the approval, make a project in India, and a
   key in it. Type the key only on the server. A key of another country is refused unless you answer `yes`, because the audio would leave India.
   Until India is approved, take `sarvam`; then `both`.
2. **JewelOS, as Super Admin: Store Intelligence > Settings > Live > Change.** **Live text while a chat goes on**, **Live alerts**, and which alerts. **Who is told** is not a list here: the store's manager in **Users > Branches & departments**, people with the role Manager in that store, the Directors who were
   given the store or its franchise, and whoever has **Alerts and chats of stores** for it in **Users > Edit > Section access > Store Intelligence** (0688). The page names them for each store; **Nobody** in red means that
   no one would hear of it. An Admin or Super Admin asks for alerts in **Live > My alerts**; there everybody can also be silent for a while. Nobody is ever told about their own chat.
3. **Send me a test alert** on the same page. With app 1.0.33 it should reach your phone in a few seconds while a chat you would be told about goes on, otherwise within a minute. If not: the JewelOS app needs notifications allowed and **Keep JewelOS running**;
   an iPhone or a computer needs browser alerts allowed.
4. **The Android app** from 1.0.33 keeps a line to Supabase open while a chat you would be told about goes on, and is told at once; 1.0.32 asks every 10 seconds. It also shows one notice for each client, and on an unlocked phone a card over other apps when **Display over other apps** is allowed. Publish it with `scripts/release-mobile.ps1`.
5. **Try it:** one phone records, a manager has **Live** open on another device. Say: "यह तो बहुत महंगा है, हम बाद में सोचेंगे". The alert shows the words and what to do; **Step in** tells the others, as **I'm going** does on the phone's notice.
6. **Finished transcript** decides the cost (step 13). **Listen again after the chat** keeps the transcript as it is today. **Use the live text** saves that second listening; when a part was
   missed, was garbled, or Sindhi was spoken with Soniox, the chat is listened to again by itself. Before choosing it, record five chats with **Listen again**, and compare **Live** with the finished transcript.

Who may see it: **Follow chats live and get live alerts** and **Review branch recordings** in Permission management (Super Admin, Admin and Manager have both), for their own stores, and the people chosen in Users (0688). Other salespeople have no
live screen. Live text and alerts are erased with the chat.

Tell the staff that managers can follow chats live, and make sure that the notice to customers covers it, and Soniox if you use it.

## 9. Show it

The day before: do step 8, then record six to eight role plays of two to four minutes with different people and endings (sold, comes back,
too expensive, only looking). With five or more chats the figures in Reports fill. Review and approve two, assign one next action.

On the day:

1. Laptop on the big screen with JewelOS open as Super Admin; phone charged, on mobile data as well as Wi-Fi.
2. **Devices** on the screen while a colleague starts a conversation on the phone. Two minutes of role play in Hindi and English. **Finish and save**.
3. While it is prepared, open yesterday's best chat: the summary, **Transcript** in **English** and **Original**, a note with its quote, and press
   the quote to hear that moment.
4. **Next actions > Assign**, and show the task in Tasks. Then **Follow-ups** and **Reports**.
5. Back to the new chat: it is ready.

If the internet or the server fails, show yesterday's chats: they are in Supabase and need no server, except for playing sound. For a room without
any internet use the sample data of step 2.

## 10. Set up the salespeople's phones

1. JewelOS app 1.0.28 or newer, signed in as that person.
2. Android **Settings > Apps > JewelOS**: Microphone **While using the app**, Notifications **Allow**, Battery **Unrestricted**.
3. Xiaomi, Redmi, POCO, Vivo, iQOO: also **Autostart** on. Oppo, Realme, OnePlus: **Allow background activity**. Samsung: add
   JewelOS to **Never sleeping apps**.
4. Keep 1 GB free. Store Wi-Fi or mobile data; an hour of audio is about 115 MB. Without internet about 35 minutes wait on the
   phone; after that recording stops and has to be resumed.
5. A two-minute test with the screen locked. Name the phone in **Devices**, for example "Counter 2 phone".

Start with one store and two or three people for a week. Then add people in **Settings > Recording > Change**.

Do not force-stop the app, sign out or update it during a chat. A phone call pauses the recording; open JewelOS and press
Resume.

## 11. Change the models

On the server (step 6.1):

```bash
cd /opt/jewelos/app/services/recorder/deploy && sudo nano .env
```

Change the lines, press Ctrl+O, Enter, Ctrl+X, and then, not pasted together with the line above:

```bash
sudo bash setup.sh        # starts the change and checks it
```

| You want | Lines in `.env` |
| --- | --- |
| Claude for the reviews (works in the owner's account, about six times the price) | `RECORDER_ANALYZER_MODEL=in.anthropic.claude-haiku-4-5-20251001-v1:0` |
| The newest Claude, once AWS has opened it for the account | `RECORDER_ANALYZER_MODEL=in.anthropic.claude-haiku-5-5` or `in.anthropic.claude-sonnet-5-6` |
| Another service for the live text | `sudo bash setup.sh live` (step 8a) |
| Another model for the live English and alerts | `RECORDER_WATCHER_MODEL=`. It must answer within a few seconds |
| Back to the standard | `RECORDER_ANALYZER_MODEL=openai.gpt-oss-120b-1:0`, `RECORDER_ANALYZER_EFFORT=` empty |
| Another Bedrock model | `RECORDER_ANALYZER_MODEL=` its model id in Mumbai, or a profile id that starts with `in.`. Others are refused on purpose, so that chats stay in India |
| A second model when the first fails | the three `RECORDER_ANALYZER_FALLBACK_` lines. Its reviews always wait for a manager |
| Another model for the English text and the names | `RECORDER_READER_MODEL=`. It writes much more than a review, so its price counts more |
| The shop's own words recognised better | `PROCESSOR_KEYTERMS=` up to 50, separated by commas: collection names, staff names. It replaces the list in `services/recorder-processor/cloud.py` |
| Always one language | `PROCESSOR_SARVAM_LANGUAGE=hi-IN` (or `gu-IN`, `sd-IN`, `en-IN`). Leave `unknown` while customers speak different ones |
| Audio that never leaves AWS | Update the stack to **Server size** `g4dn.xlarge` (new server: connect again), then `PROCESSOR_ENGINE=indic_conformer`, `PROCESSOR_LANGUAGE=hi`. One language only, so not for Gujarati and Sindhi beside Hindi; English words come out in Devanagari |
| Whisper on the GPU | the same with `PROCESSOR_ENGINE=whisper` |
| An open model on the server for the reviews | `g6.xlarge` or `g5.xlarge`, and the lines under B) in `.env.example` |

New chats use the new model. For an old one press **Score again**. To judge a model, score the same five chats with both and
compare the notes. **Settings > Processing** shows which model wrote how many reviews.

The prompts are `services/recorder/prompts.py` (raise `PROMPT_VERSION` with a change) and `readable.py`; the areas and weights are in
**SOP > Change**.

## 12. Look after it

- **Every week:** **Settings > Processing**. "Waiting" should fall to 0 and "Failed, 7 days" stay near 0. Look at the Sarvam balance.
- **The alarm e-mail** means the server has a problem. EC2 > the server > **Instance state > Reboot**. Phones keep their audio.
- **Newer code** (after a merge that touches `services/`):

  ```bash
  cd /opt/jewelos/app && sudo git pull && cd services/recorder/deploy && sudo bash setup.sh
  ```

- **Logs:** `sudo docker compose ps` and `sudo docker compose logs --tail 50 worker` (or `ingest`, `live`, `analysis`, `speech`, `caddy`).
  They hold codes, never words or audio.
- **Changing the stack** (size, days): **CloudFormation > Update**, same template. AWS may put a new server in place of the
  old one. Connect again and run `setup.sh`: it restores the settings from AWS Parameter Store. Audio and texts are not on the server.
- **Keep audio for** in JewelOS and the days in the stack must be the same number.

| What you see | What to do |
| --- | --- |
| "Recording is switched off for the business." | Step 7.2 |
| No **Start conversation** | The person lacks **Record sales conversations** or is not ticked in step 7.2 |
| "Recording is not connected to its server yet" on **Start conversation** | In Supabase, enter `RECORDER_UPLOAD_URL` (`https://rec.mkjewels.net`) and `RECORDER_STREAM_URL` (`wss://rec.mkjewels.net`) again |
| In the app, "JewelOS may not use the microphone or show its recording notice" | Phone **Settings > Apps > JewelOS > Permissions**: allow **Microphone** and **Notifications** |
| "Recording stopped" at the top of every page or in the notification | Open it: it says why. **Continue** goes on with the same chat; **Finish and save** ends it |
| A chat says "Not finished" | The rest is still on the device that recorded it. Open JewelOS there, then **Finish and save** |
| It stays on Saving | No internet, or `readyz` does not answer. Keep JewelOS open; **Try sending again** |
| It stays in "Being prepared" | The check of step 6.5: usually no Sarvam credit or a refused key |
| Lines in another language without English | The line "English and who is who" of the check |
| No **Cost of this chat** | The chat is from before the server had this update, or the person lacks "See Store Intelligence analytics for every branch". "?" means the model has no price in `.env` |
| "There is no live text for this chat" | Live text was off when it began, or the server was just restarted. The finished transcript is not affected. Otherwise run the check |
| Live text, but nobody gets an alert | **Settings > Live**: is somebody named for the store? Then **Send me a test alert** |
| Too many alerts | Untick kinds in **Settings > Live > Change**, and press **Not useful** on the wrong ones: they show what to change in `services/recorder/watch.py` |
| Text but no review | **Turn analysis on**; under 25 words there is none |
| `readyz` answers `unavailable` | Run the check. Afterwards look at "Failed, 7 days" in Settings |
| No certificate for the address | Step 5; then `sudo docker compose restart caddy` |

## 13. What it costs

List prices checked in December 2026 and on 1 January 2027, without tax; $1 is taken as ₹95. Lines marked * are estimates. Confirm them before you decide.

**Every month, also when nobody records: about $24 (₹2,300)**

| Item | Cost a month |
| --- | --- |
| Server `t3.small`, always on ($0.0224 an hour) | $16.35 |
| Its disk, 30 GB* | $2.75 |
| Its fixed public address* | $3.65 |
| Encryption key and alarm* | $1.10 |

**For each hour of conversation: at most about ₹39, so about ₹19 for a half-hour chat.** Nine tenths of it is speech to text. Long silences are left out before
that step, so an hour with quiet stretches costs less. JewelOS shows the real figure: a chat > **Overview** > **Cost of this chat**, and **Settings > Processing** > **AI cost this month**.

| Item | Cost an hour |
| --- | --- |
| Sarvam: speech to text and who spoke (₹0.59 a minute) | ₹35.40 |
| Amazon Bedrock, gpt-oss-120b: English, names and review*, at the half-price tier. Twice that when the tier is not free; almost nothing for a chat in English, apart from the review (about ₹0.15) | ₹2.30 |
| Storing the audio, with 7 days kept* | ₹0.90 |

**With live text (step 8a), for each hour of conversation***. English, names and alerts cost about ₹4, or ₹10 while somebody watches.

| Live text by | Finished transcript | Cost an hour |
| --- | --- | --- |
| Soniox | The live text | ₹17 to ₹23 |
| Sarvam | The live text | ₹35 to ₹41 |
| Both | The live text | ₹47 to ₹53 |
| No live text | as above | ₹39 |
| Soniox | Listened to again by Sarvam | ₹54 to ₹60 |
| Sarvam | Listened to again by Sarvam | ₹72 to ₹78 |
| Both | Listened to again by Sarvam | ₹84 to ₹90 |

A stream at Soniox is paid for as long as it is open, so it is closed when nobody has spoken for a minute. One recording can last 4 hours; for a longer day press **Record another chat**.

**Whole months without live text, with 18% GST on everything***

| Use | Hours | Before tax | With GST |
| --- | --- | --- | --- |
| Testing | 10 | ₹2,690 | ₹3,170 |
| 3 salespeople, 2 hours a day, 26 days | 156 | ₹8,300 | ₹9,800 |
| 10 salespeople, 2 hours a day, 26 days | 520 | ₹22,400 | ₹26,400 |

- **Already paid for:** Supabase, the web hosting, the domain and the Android app. Supabase Pro includes 2 million function calls a month and
  takes $2 for each further million. Waiting uses about 0.75 million a month*, each recorded hour about 3,600.
- **Other models, for 1,000 half-hour chats*:** gpt-oss-120b $12 to $24, Claude Haiku 4.5 $123, Claude Haiku 5.5 $12; reviews with Claude Sonnet 5.6 $66 more.
- **Your own speech model instead of Sarvam:** a `g4dn.xlarge` is about $423 a month always on, $229 for 13 hours a day. It becomes cheaper only
  above roughly 1,000 recorded hours a month.
- **The earlier test servers** cost about $8 to $10 a month* until step 15 is done.

The model figures come from the length of a half-hour chat. The bills of Sarvam and AWS are what counts; JewelOS reckons with list prices.

## 14. Switch off or go back

- **Stop recording:** Settings > Recording > Change, **Recording on** off. Running recordings are refused within a minute of
  audio. Everything saved stays.
- **Stop the reviews:** **Turn analysis off**.
- **Cut the server off:** delete `RECORDER_INGEST_SECRET` in Supabase.
- **Undo the screens:** revert the merge commit on `main`. Migration 0650 stays; it only adds, and corrections go in a new migration.
- **Cut Sarvam off:** delete the key in its dashboard.
- **Stop paying:** EC2 > stop the server, or delete the stack. The audio bucket and its key stay until you empty and delete them.

## 15. The earlier test servers

Nothing of the standalone app of July is used: not its EC2 or Spot servers, Elastic IP, Lambda functions, schedules, Ollama, Telegram bot,
Supabase project or Android app. The new server is always on, so nothing has to start or stop it. When the new one has worked for a week, clear
the old one (the exact names of 2026-12-31 are in the owner's guide; `MK_Referral_Backend` in the same account is a different, running system) in this order: schedules and Lambda first (they could start it again), Spot requests (cancelling a server alone makes a persistent
request order a new one), servers, disks, snapshots, the Elastic IP (it costs money while unused), launch templates, roles and keys, the DNS
record `store`, then the old tokens (Telegram, Hugging Face, Gemini) and the old app on the phones.

## 16. Not built, not proven

- Customer 1 and 2, names and who decides (0684) are tested with invented lines only. How often the right person is named with Soniox, and how Soniox and Sarvam compare on the same
  recordings, is not measured. Names, Decides and person numbers need the newer recorder server (step 12 "Newer code"); they add at most about ₹1 for an hour that somebody watches*, ₹0.10 otherwise*.
- Live text and alerts (8a) have been tried only with stand-ins for Soniox, Sarvam's short clips and the model. Two public comparisons of 2026 (one by a competitor of both) found clearly fewer wrong words with Sarvam in
  Hindi, Marathi and Gujarati. They used other recordings than a jewellery shop; step 8a.6 is the test with yours. `both` (0686) has never run with the real services.
- How fast an alert reaches a phone (0686) is not measured on a phone. The goal is under 5 seconds from the words to the phone for plain words of trouble. Supabase cannot wake a phone
  that Android or its maker has put to sleep: there it can take up to a minute or longer, so **Keep JewelOS running** and **One more switch** matter on managers' phones.
- Sarvam, Bedrock and a real phone have not been tried with this code: the tests use stand-ins with the same interface. Steps 6 and 8 are that test.
- The link from a chat to the client's profile. It needs a decision first: chats are erased after at most 90 days, so a
  profile can keep the summary, products, budget and outcome longer only if the consent says so.
- Training video: the lesson still shows the old tabs and has to be recorded again (`docs/TRAINING_VIDEOS.md`).
- Age and gender of customers are never guessed.

## 17. Your SOP documents as the checklist (0692)

1. Once: `supabase.cmd functions deploy sop-checklist --use-api`. It uses the key Ask Kiara has already (`ANTHROPIC_API_KEY`).
2. **Store Intelligence > SOP > Documents.** The Sales documents of Ask Kiara are ticked. Add those for everyone that are about customers, such as the greeting standards. **Make checklist**.
3. Read the **Draft**. Set what cannot be heard to **By the manager**. Keep **Must** for the few steps that lose a sale. **Save**.
4. **Try it** on two or three chats you know. Reword a step that was judged wrongly.
5. **Use this checklist.** New chats are checked with it.

Costs*: a proposal about ₹15 to ₹30; a try as much as a review (under ₹2); a longer checklist adds about ₹0.20 to each review. Not tried with the real AI yet: how good the first proposal is, and how long it takes.
