# GenesisLead Backend

Node.js + Express + MongoDB API for the GenesisLead enquiry form.

## Local setup
1. Install Node.js 20+.
2. Run `npm install`.
3. Copy `.env.example` to `.env`.
4. Put your MongoDB Atlas connection string in `MONGO_URI`.
5. Set `FRONTEND_URL` to your Vercel URL.
6. Run `npm run dev`.

## API
- `GET /api/health`
- `POST /api/leads`
- `GET /api/leads?limit=25`
- `PATCH /api/leads/:id/status`

The GET/PATCH lead-management routes should be protected with admin authentication before production use.

Recommended architecture:
Vercel frontend → Render backend → MongoDB Atlas.
