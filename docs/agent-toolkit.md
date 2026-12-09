# Built with the AWS Agent Toolkit

In My Hand was built and is deployed with the `aws-amplify` skill of the AWS Agent Toolkit, on Amplify Gen 3.

## The skill

```console
$ aws agent-toolkit list-installed-skills --query "skills[].name"
[
    "aws-amplify"
]
```

## What it built and runs

| Part of the app | Where it is in this repository |
|---|---|
| The Amplify Gen 3 project and its two environments, preview and production | [`amplify.jsonc`](../amplify.jsonc) |
| The PostgreSQL schema and every rule of the guard, as migrations the deploy applies | [`migrations/`](../migrations) |
| The site and the Node.js reading route, packaged for Amplify compute | [`scripts/package-amplify.mjs`](../scripts/package-amplify.mjs) |
| Prebuilt deploys (`aws amplifygen3 deploy --prebuilt`), then a check that the backend and the site answer | [`scripts/deploy.mjs`](../scripts/deploy.mjs) |
| The Bedrock API key as an encrypted Amplify secret; the reader models switch with an Amplify variable (`READER_MODEL`, `CHECKER_MODEL`) | [`server/index.ts`](../server/index.ts), [`.env.example`](../.env.example) |
| The sign-in and Data API clients, configured from `aws amplifygen3 backend info` | [`src/lib/backend.ts`](../src/lib/backend.ts) |

## A production deploy

The last lines of `node scripts/deploy.mjs production`, 9 December 2026: the deploy that applied the ink check
([migration](../migrations/20261209115257_the_database_checks_the_ink.sql)) to the production database:

```console
DeploymentID 412upyt5ee created in Environment production!
  Visit:    https://in-my-hand.amplify.app
  -> Queued...
  -> In progress...
  OK Migrations applied in 10s (1 applied, 2 skipped)
  OK Built in 0.8s
  OK Deployed in 6.8s
  OK Deployment succeeded! (20s)
OK Backend READY on branch production: 1 migration applied (20261209115257_the_database_checks_the_ink), 2 already applied; /health answers 200
OK https://in-my-hand.amplify.app answers 200 after 1s
```
