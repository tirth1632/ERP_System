# Public Website Backend Integration Guide

The contact page sends inquiries to the Joyous Next.js portal. When starting both projects locally with run.bat, open http://127.0.0.1:5173/contact and look in CRM → Leads → Website inquiries. The new lead is unassigned until a CRM administrator or sales head assigns it. The reference shown to the visitor is the CRM lead number.

## Configuration Environment Variables (`frontend/.env`)

- Leave `VITE_API_BASE_URL` empty locally. The Vite development server forwards only the inquiry endpoint to http://127.0.0.1:3000.
- For the public website, configure an HTTPS reverse proxy for the inquiry endpoint or set `VITE_API_BASE_URL` to a reachable HTTPS backend origin and rebuild the website. Never put a localhost URL in a public build. The backend accepts joyousindustries.in and www.joyousindustries.in over HTTPS. Additional origins can be configured in `WEBSITE_ORIGINS` separated by commas. Do not publish the development portal or demo accounts. Configure inbound rate limits on the public proxy.
- `VITE_CMS_LOGIN_URL` — Optional external login URL if the existing Company Management System runs on a separate domain/port. Defaults to internal route `/login`.
- `VITE_GOOGLE_MAPS_EMBED_URL` — Embeddable Google Maps iframe URL for the Contact page.
- `VITE_WHATSAPP_NUMBER` — International phone number for WhatsApp B2B inquiry links.
- `VITE_CAPTCHA_PROVIDER` — `none` | `turnstile` | `recaptcha`.
- `VITE_CAPTCHA_SITE_KEY` — Public site key when CAPTCHA verification is enabled.
- `VITE_SITE_URL` — Canonical site origin used for metadata and `sitemap.xml`.

---

## Implemented & Expected Endpoints

### 1. Public Website Inquiries (Required)

- **Endpoint**: `POST /api/website/inquiries`
- **Credentials**: No portal login or API key required.
- **Request JSON Payload**:
  ```json
  {
    "fullName": "string",
    "companyName": "string",
    "email": "string",
    "phoneNumber": "string",
    "inquiryType": "General Inquiry | Product Inquiry | Manufacturing Inquiry | Business Partnership | Other",
    "productOrService": "string (optional)",
    "subject": "string",
    "message": "string",
    "websiteHoneypot": ""
  }
  ```
- **Expected Success Response (`201 Created` / `200 OK`)**:
  ```json
  {
    "success": true,
    "inquiryId": "string",
    "referenceNumber": "string (optional)",
    "message": "string (optional)"
  }
  ```
- The server validates the form, rejects a filled honeypot, caps the body at 24 KiB and limits submissions to ten per minute per address per process. Identical submissions within a minute return the existing reference.

### 2. Dynamic Product Catalog (Optional / Documented)

- **List Endpoint**: `GET /api/website/products`
- **Detail Endpoint**: `GET /api/website/products/:slug`
- **Fallback Behavior**: Displays clearly labeled configurable placeholder products from `frontend/src/data/products.ts` until the API returns live catalog entries.

### 3. Dynamic Gallery (Optional / Documented)

- **Endpoint**: `GET /api/website/gallery`
- **Fallback Behavior**: Displays replaceable temporary industrial photos from `frontend/src/data/gallery.ts` until the API returns live items.
