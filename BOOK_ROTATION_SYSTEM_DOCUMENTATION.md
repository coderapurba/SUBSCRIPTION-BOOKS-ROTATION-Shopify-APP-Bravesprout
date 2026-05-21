# Shopify Loop Subscription Book Rotation System

## Overview

This project is a custom Shopify application that automatically rotates books for Loop Subscription renewal orders.

Customers subscribe to a single subscription product, but each renewal order automatically receives the next book in a predefined rotation sequence.

---

# Technology Stack

- Shopify
- Loop Subscriptions
- Shopify Flow
- Shopify Admin GraphQL API
- Shopify Custom App
- React Router Shopify App
- Prisma ORM
- Prisma Postgres
- Vercel
- GitHub

---

# Business Logic

Example Rotation:

1. Chemistry
2. Math
3. Physics
4. La Ley De Murphy
5. 100,000 Whys

After the last book:

Restart from Book #1

---

# Shopify Configuration

## Customer Metafields

Namespace:

book_subscription

Fields:

### current_index

Stores the customer's current book position.

Example:

0
1
2
3

### variant_type

Stores the subscription variant purchased.

Examples:

buy_1
buy_2
buy_3

### mode

Current rotation mode.

Value:

restart

---

# Metaobject Configuration

Metaobject:

Book Subscription Rotation

Fields:

- Book Product
- Buy 1 Variant
- Buy 2 Variant
- Buy 3 Variant
- Sort Order
- Active Status

Purpose:

Allows administrators to manage the book sequence directly from Shopify Admin.

---

# Loop Subscription Integration

Loop remains responsible for:

- Subscription creation
- Subscription billing
- Subscription contracts
- Renewal order generation

The application modifies renewal orders after Loop creates them.

---

# Shopify Flow

Trigger:

Order Created

Conditions:

- Order contains a selling plan
- Product equals main subscription product

Action:

Send HTTP Request

POST:

https://subscription-books-rotation-shopify.vercel.app/api/book-rotation

Headers:

x-book-rotation-secret

Payload:

{
  "order_id": "{{ order.id }}",
  "order_name": "{{ order.name }}",
  "customer_id": "{{ order.customer.id }}",
  "email": "{{ order.email }}"
}

---

# Application Workflow

## First Subscription Order

Actions:

- Save customer metafields
- Save variant type
- Save rotation index

No product replacement occurs.

---

## Renewal Orders

Actions:

1. Read customer metafields
2. Determine next book
3. Determine correct variant
4. Start Shopify Order Edit
5. Remove current subscription item
6. Add next book variant
7. Commit order edit
8. Update customer rotation index

---

# Order Editing

Uses Shopify Admin GraphQL API:

## orderEditBegin

Creates editable order.

## orderEditSetQuantity

Removes existing line item.

## orderEditAddVariant

Adds next rotation product.

## orderEditCommit

Finalizes order changes.

---

# Database

Provider:

Prisma Postgres

Prisma Configuration:

```prisma
datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}
```

---

# Deployment

Hosting:

Vercel

Repository:

GitHub

Build Command:

```bash
npx prisma generate && npx prisma db push && npm run build
```

---

# Environment Variables

Required:

DATABASE_URL

SHOPIFY_API_KEY

SHOPIFY_API_SECRET

SHOPIFY_APP_URL

SCOPES

BOOK_ROTATION_SECRET

---

# Major Issues Resolved

- SQLite database issue on Vercel
- Prisma session table missing
- Offline Shopify session creation
- Shopify app reinstall flow
- GraphQL field mismatch
- CalculatedLineItem lookup issue
- Order edit replacement logic
- Renewal rotation logic
- Customer metafield tracking
- Metaobject-driven rotation system

---

# Final Result

The system now:

- Supports Loop Subscriptions
- Rotates books automatically
- Updates customer progress
- Uses Shopify Flow automation
- Uses Shopify Admin API order editing
- Requires no manual intervention
- Supports unlimited subscription renewals
