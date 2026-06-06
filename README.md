# Nested Category Management Service

A scalable GraphQL API for unlimited-depth nested categories using the **Materialized Paths** pattern (`,Grandparent,Parent,Child,`). Built with Node.js, Express, Apollo Server, MongoDB, and Redis.

## Prerequisites

- [Docker Desktop](https://www.docker.com/products/docker-desktop/) (or Docker Engine + Compose v2)

## Quick Start

From the project root:

```bash
docker compose up --build
```

Wait until all three services are healthy:

| Service | URL |
|---------|-----|
| GraphQL | http://localhost:4000/graphql |
| Health  | http://localhost:4000/health |
| MongoDB | localhost:27017 |
| Redis   | localhost:6379 |

Open Apollo Sandbox at http://localhost:4000/graphql or send POST requests with `Content-Type: application/json`.

## Environment Variables

| Variable | Default (Docker) | Description |
|----------|------------------|-------------|
| `MONGO_URI` | `mongodb://mongodb:27017/category_db` | MongoDB connection string |
| `REDIS_URL` | `redis://redis:6379` | Redis connection string |
| `PORT` | `4000` | HTTP server port |

Copy `.env` for local non-Docker development (point `MONGO_URI` / `REDIS_URL` to localhost).

MONGO_URI=mongodb://mongodb:27017/category_db
REDIS_URL=redis://redis:6379
PORT=4000

## Local Development (without Docker)

```bash
npm install
npm run dev
```

Requires MongoDB and Redis running locally with matching env vars.

## Database Schema (MongoDB)

### What is MongoDB used for here?

MongoDB is the **primary data store** for this service. Category records are persisted as JSON-like **documents** inside a **collection**. The app connects via Mongoose (ODM) using:

```
mongodb://mongodb:27017/category_db
```

| MongoDB term | In this project |
|--------------|-----------------|
| Database | `category_db` |
| Collection | `categories` (Mongoose pluralizes model `Category`) |
| Document | One category row (e.g. Electronics, Phones) |
| ODM | Mongoose — defines schema, validation, and indexes in TypeScript |

Unlike SQL tables with fixed columns, MongoDB stores flexible documents. Here we use a **defined schema** in [`src/models/Category.ts`](src/models/Category.ts) so every category has consistent fields and indexes.

### Category document schema

| Field | Type | Required | Indexed | Description |
|-------|------|----------|---------|-------------|
| `_id` | ObjectId | auto | yes (default) | Unique document ID (exposed as GraphQL `id`) |
| `name` | String | yes | yes, **unique** | Globally unique category name |
| `parentId` | ObjectId \| null | no | yes | Reference to immediate parent category; `null` for root |
| `path` | String | yes | yes | Materialized path string (see below) |
| `isActive` | Boolean | no (default `true`) | yes | Soft-active flag; cascade deactivation sets this to `false` |
| `createdAt` | Date | auto | no | Set by Mongoose `timestamps` |
| `updatedAt` | Date | auto | no | Set by Mongoose `timestamps` |

### Materialized path (`path` field)

Each category stores its full ancestry as a comma-delimited string:

| Category | `parentId` | `path` |
|----------|------------|--------|
| Electronics (root) | `null` | `,Electronics,` |
| Phones | Electronics `_id` | `,Electronics,Phones,` |
| Smartphones | Phones `_id` | `,Electronics,Phones,Smartphones,` |

**Why both `parentId` and `path`?**

- `parentId` — quick lookup of the **immediate parent** (used by GraphQL `parent` resolver)
- `path` — efficient **subtree operations** (deactivate/delete all descendants via regex prefix match)

### Example MongoDB document

```json
{
  "_id": "6a16a85f9120a2aef584c254",
  "name": "Phones",
  "parentId": "6a16a8419120a2aef584c251",
  "path": ",Electronics,Phones,",
  "isActive": true,
  "createdAt": "2026-06-06T10:30:00.000Z",
  "updatedAt": "2026-06-06T10:30:00.000Z"
}
```

### Indexes

| Index | Purpose |
|-------|---------|
| Unique on `name` | Enforces globally unique category names |
| Index on `parentId` | Fast parent lookups |
| Index on `path` | Fast subtree queries and sorting by tree order |
| Index on `isActive` | Filter active/inactive categories |

### How subtree operations use `path`

When `deactivateCategory` runs on Electronics, MongoDB executes one update matching all documents whose `path` starts with `,Electronics,`:

```
path matches ^,Electronics,
  → Electronics
  → Phones
  → Smartphones
  → (any deeper descendants)
```

All matched documents get `isActive: false` in a single `updateMany` operation.

### Inspect data in MongoDB (optional)

With Docker running:

```bash
docker compose exec mongodb mongosh category_db --eval "db.categories.find().pretty()"
```

## GraphQL API

### Queries

- `getCategories` — list all categories (sorted by path)
- `getCategory(id)` — fetch one category by ID
- `searchCategoryByName(name)` — find by globally unique name

### Mutations

- `createCategory` — create root or child category
- `updateCategory` — rename and/or reparent (rewrites descendant paths)
- `deactivateCategory` — deactivate node and entire subtree (single `updateMany`)
- `deleteCategory` — hard-delete node and entire subtree

### Field resolver

- `Category.parent` — resolves immediate parent in the same response

---

## GraphQL Test Snippets

Use these as POST bodies to `http://localhost:4000/graphql`.

### 1. Create root category

```json
{
  "query": "mutation CreateRoot($input: CreateCategoryInput!) { createCategory(input: $input) { id name path parentId isActive } }",
  "variables": {
    "input": {
      "name": "Electronics"
    }
  }
}
```

Expected path: `,Electronics,`

### 2. Create nested child (replace `PARENT_ID` with Electronics id)

```json
{
  "query": "mutation CreateChild($input: CreateCategoryInput!) { createCategory(input: $input) { id name path parentId isActive parent { id name path } } }",
  "variables": {
    "input": {
      "name": "Phones",
      "parentId": "PARENT_ID"
    }
  }
}
```

Expected path: `,Electronics,Phones,`

### 3. Create deeper nested child (replace `PHONES_ID`)

```json
{
  "query": "mutation CreateGrandchild($input: CreateCategoryInput!) { createCategory(input: $input) { id name path parentId isActive } }",
  "variables": {
    "input": {
      "name": "Smartphones",
      "parentId": "PHONES_ID"
    }
  }
}
```

Expected path: `,Electronics,Phones,Smartphones,`

### 4. List all categories (tree validation)

```json
{
  "query": "{ getCategories { id name path parentId isActive } }"
}
```

### 5. Get category with parent resolution

```json
{
  "query": "query GetOne($id: ID!) { getCategory(id: $id) { id name path isActive parent { id name path } } }",
  "variables": {
    "id": "PHONES_ID"
  }
}
```

### 6. Search category by name

```json
{
  "query": "query Search($name: String!) { searchCategoryByName(name: $name) { id name path isActive parent { name } } }",
  "variables": {
    "name": "Phones"
  }
}
```

### 7. Update category name (rewrites paths for subtree)

```json
{
  "query": "mutation Update($input: UpdateCategoryInput!) { updateCategory(input: $input) { id name path isActive } }",
  "variables": {
    "input": {
      "id": "PHONES_ID",
      "name": "MobilePhones"
    }
  }
}
```

### 8. Cascade deactivate (blocks entire subtree)

```json
{
  "query": "mutation Deactivate($id: ID!) { deactivateCategory(id: $id) { id name path isActive } }",
  "variables": {
    "id": "ELECTRONICS_ID"
  }
}
```

Verify cascade — all descendants should show `isActive: false`:

```json
{
  "query": "{ getCategories { name path isActive } }"
}
```

### 9. Delete category subtree

```json
{
  "query": "mutation Delete($id: ID!) { deleteCategory(id: $id) }",
  "variables": {
    "id": "ELECTRONICS_ID"
  }
}
```

### 10. Duplicate name conflict (expect error)

```json
{
  "query": "mutation CreateRoot($input: CreateCategoryInput!) { createCategory(input: $input) { id name } }",
  "variables": {
    "input": {
      "name": "Electronics"
    }
  }
}
```

## End-to-End Test Cases

### Test Case A: Cascade deactivation for all descendants

1. Create a root category:

```graphql
mutation {
  createCategory(input: { name: "Books" }) {
    id
    name
    path
    isActive
  }
}
```

2. Create a child under `Books` (replace `BOOKS_ID`):

```graphql
mutation {
  createCategory(input: { name: "Fiction", parentId: "BOOKS_ID" }) {
    id
    name
    path
    isActive
  }
}
```

3. Create a grandchild under `Fiction` (replace `FICTION_ID`):

```graphql
mutation {
  createCategory(input: { name: "SciFi", parentId: "FICTION_ID" }) {
    id
    name
    path
    isActive
  }
}
```

4. Verify all are active:

```graphql
query {
  getCategories {
    name
    path
    isActive
  }
}
```

5. Deactivate root (replace `BOOKS_ID`):

```graphql
mutation {
  deactivateCategory(id: "BOOKS_ID") {
    id
    name
    isActive
  }
}
```

6. Verify cascade result:

```graphql
query {
  getCategories {
    name
    path
    isActive
  }
}
```

Expected result: `Books`, `Fiction`, and `SciFi` all have `isActive: false`.

### Test Case B: Redis read cache and automatic invalidation

1. Confirm cache keys are initially empty or minimal:

```bash
docker compose exec redis redis-cli KEYS "categories:*"
docker compose exec redis redis-cli KEYS "category:*"
docker compose exec redis redis-cli KEYS "search:*"
```

2. Call a read query to populate cache:

```graphql
query {
  getCategories {
    id
    name
    path
    isActive
  }
}
```

3. Verify cache key exists:

```bash
docker compose exec redis redis-cli KEYS "categories:*"
docker compose exec redis redis-cli GET categories:all
```

4. Run a mutation to modify data (any of create/update/deactivate/delete):

```graphql
mutation {
  createCategory(input: { name: "CacheTestRoot" }) {
    id
    name
    path
  }
}
```

5. Verify category cache keys were invalidated:

```bash
docker compose exec redis redis-cli KEYS "categories:*"
docker compose exec redis redis-cli KEYS "category:*"
docker compose exec redis redis-cli KEYS "search:*"
```

6. Call `getCategories` again and confirm cache is rebuilt:

```graphql
query {
  getCategories {
    id
    name
    path
    isActive
  }
}
```

```bash
docker compose exec redis redis-cli KEYS "categories:*"
```

---

## Architecture

```
Client → Express/Apollo → Resolvers → Redis (cache) / MongoDB (source of truth)
Mutations → MongoDB → bustAllCategoryCaches()
```

**Materialized path format:** `,Segment1,Segment2,Segment3,`

Category names are globally unique. Descendant operations use regex prefix matching on `path`.

## Project Structure

```
src/
  config/
    db.ts          # Mongoose connection
    redis.ts       # Redis client + cache helpers
  models/
    Category.ts    # Mongoose schema
  graphql/
    typeDefs.ts    # GraphQL schema
    resolvers.ts   # Queries, mutations, parent resolver
  utils/
    path.ts        # Path build + regex escape helpers
  index.ts         # Server bootstrap
```

## Stop Services

```bash
docker compose down
```

To remove persisted MongoDB data:

```bash
docker compose down -v
```
