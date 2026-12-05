# Backlog PM — Getting Started

> 日本語: [導入手順.md](導入手順.md)

Before using Backlog PM, you need to prepare Backlog (once per project) and set up each member (once per person).

> The app's user interface is in Japanese. Menu names in Backlog may differ slightly depending on your Backlog language setting and plan.
>
> Check before rolling out:
> - Whether custom fields are available on your Backlog plan (some plans do not include them)
> - Who can add custom fields in your space (project administrator or space administrator)

---

## 1. Prepare Backlog (project administrator, once per project)

### 1-1. Add three custom fields
In the target project, open **Project Settings → Custom Fields** and add these three fields.

| Name (suggested) | Type | Purpose | Settings |
|---|---|---|---|
| 実績開始日 (Actual start) | Date | The day work actually started | Not required / all issue types |
| 実績終了日 (Actual end) | Date | The day work actually finished | Not required / all issue types |
| 先行課題 (Predecessors) | Text (single line) | Keys of issues that must finish before this one | Not required / all issue types |

- The names can be anything: you map them to their roles in the app. Using the same names in every project makes setup easier.
- **Predecessors** holds comma-separated issue keys (for example `KAN-10,KAN-12`).
- Do not make the fields required, or Backlog will ask for them every time someone creates an issue.

### 1-2. Standard fields used as-is
These are standard Backlog fields. Nothing needs to be added.

| Backlog field | Meaning in the app |
|---|---|
| Start Date / Due Date | Planned period |
| Estimated Hours / Actual Hours | Planned / actual effort (hours) |
| Milestone | Milestone (its due date = release date) |
| Parent Issue | Parent–child relation (one level) |

### 1-3. Project members
Anyone who changes issues from the app must be a member of the project. Changes are made with that person's permissions and appear in Backlog's history under their name.

---

## 2. Set up each member (once per person)

### 2-1. Issue an API key
1. In Backlog, click your avatar (top right) → **Personal Settings** → **API**.
2. Enter a memo such as "Backlog PM" and click **Submit**.
3. Copy the API key that appears.

- Treat the API key like a password. Do not share it or paste it into chat or email.
- The app stores the key encrypted with the OS (Windows: DPAPI; macOS: Keychain). On a new PC, issue a new key. You can delete keys you no longer need on the same Backlog page.

### 2-2. Launch the app (Windows)
1. Download `BacklogPM-<version>-win-x64.zip` from [Releases](https://github.com/blktama/backlog-pm/releases) and unzip it anywhere (for example, Documents).
2. Double-click `Backlog PM.exe` in the folder.
3. If Windows shows "Windows protected your PC", click **More info → Run anyway**. The app is not code-signed.

### 2-2'. Launch the app (macOS)
1. Choose the zip that matches your Mac (Apple menu → **About This Mac**): **Chip: Apple M…** → `BacklogPM-<version>-mac-arm64.zip`; **Processor: Intel** → `-mac-x64.zip`. Download it from [Releases](https://github.com/blktama/backlog-pm/releases).
2. Double-click the zip to unzip it, then drag `Backlog PM` into the **Applications** folder.
3. Double-click `Backlog PM`. The first time, macOS says it cannot be opened; click **Done**.
4. Open **System Settings → Privacy & Security**, scroll down and click **Open Anyway** next to the message about "Backlog PM" (enter your password if asked). From then on it opens normally.
- When the app first saves an API key, macOS may ask to use the Keychain. Enter your login password and click **Always Allow**. This can appear again after replacing the app with a new version.
- On macOS, shortcuts use Command (⌘) instead of Ctrl (for example ⌘B collapses the side menu).

### 2-3. Initial setup in the app
1. On the setup screen, enter your space URL (for example `xxxx.backlog.com` or `xxxx.backlog.jp`) and the API key.
2. Add the projects you want to see with **＋ プロジェクトを追加 (Add project)** in the left menu. Only the projects you add are loaded; adding every project can hit Backlog's API rate limit.
3. For each project, map the custom fields from step 1-1 to **Actual start / Actual end / Predecessors**.

Tip: launch with `--demo` to try the app with sample data, without connecting to Backlog.

---

## 3. Updating to a new version
1. Quit the app.
2. Delete the old folder (on macOS, `Backlog PM` in Applications) and unzip the new version in the same place.
3. Launch it. Your API keys and view settings are kept (Windows: `%APPDATA%\Backlog PM`; macOS: `~/Library/Application Support/Backlog PM`), so no setup is needed again. On macOS you may need to click **Open Anyway** again.
