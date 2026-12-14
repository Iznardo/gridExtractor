# Contributing to gridExtractor

Thanks for wanting to help. This guide covers how to get a working setup,
what to check before you open a pull request, and the few rules that keep the
data correct.

## Before you start

- **Bugs and ideas:** open an issue first, with the team, game or screen where
  you saw it and what you expected instead. For anything bigger than a small
  fix, agree on the approach in the issue before writing code.
- **GRID access:** the extractors need a GRID.gg API key with access to the
  data you ingest. The API, the front-end and the tests don't: you can work on
  them against an existing database.
- **Data you must not share:** never commit `.env`, API keys, database dumps,
  `postgres_data/` or `config/soloq_accounts.yaml` (tracked accounts are
  scouting information). Paste no keys or raw GRID payloads into issues.

## Setup

Follow [Setup in the README](README.md#setup) for the database, the `.env`
file and the containers. For development:

```bash
# Backend: the same pinned versions CI uses
python -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements.lock

# API that reloads on every edit (mounts ./src into the container)
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d

# Front-end with hot reload on http://localhost:5173 (proxies /api)
cd frontend
npm ci
npm run dev
```

## Making a change

1. Branch from `main` with a short descriptive name (`fix/scrim-roster`,
   `feat/vision-tab`).
2. Keep each pull request to one change. Refactors go apart from behaviour
   changes.
3. Add or update tests with the change: Python tests in `tests/`, front-end
   logic tests in `frontend/tests/`.
4. Update the README when you change a command, an endpoint, a table or a
   screen it describes.

### Database changes

- Change `db/schema.sql` (used on a fresh database) **and** add the next
  numbered file in `db/migrations/` (e.g. `008_<what>.sql`) for databases that
  already exist. Apply it with `python -m src.maintenance.migrate`.
- Migrations must be safe to run on a database full of real data: no dropped
  columns or tables with data in them unless the issue agreed on it.
- Extraction must stay idempotent: running an extractor twice on the same
  series must leave the same rows. See
  [Idempotency and reprocessing](README.md#idempotency-and-reprocessing).

### Data rules worth knowing

- The draft pipeline has deliberate handling of edge cases (remakes, invalidated
  drafts, players listed twice). If a change touches drafts or first pick, add a
  test with a real case before changing the logic.
- The API is read-only. Writes belong to the extractors and the
  `src/maintenance/` scripts.
- Champion, item and rune names come from Data Dragon; don't hard-code ids.

## Checks before a pull request

CI runs these on every pull request; run them locally first.

```bash
# Backend
pytest -q

# Front-end (from frontend/)
npm run lint
npm test
npm run build        # also type-checks (tsc -b)
```

The database tests skip unless you point them at a disposable Postgres. Set
`TEST_DATABASE_URL` to a database whose name ends in `_test`: **it is wiped**
on each run.

```bash
TEST_DATABASE_URL=postgresql://user:password@localhost:5432/loldata_test pytest -q
```

For UI changes, include a screenshot or short recording of the screen before
and after in the pull request.

## Pull requests

- Say what changed and why, and how you checked it (tests, the screen you
  opened, the series you re-extracted).
- Write commit messages in the imperative, first line under ~70 characters
  ("Split lane visits by clear", not "lane visits changes").
- A maintainer reviews every pull request; expect questions on anything that
  changes stored data.

## License

By contributing you agree that your contributions are licensed under the
project's [MIT License](LICENSE).
