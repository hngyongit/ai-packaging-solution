# Database Schema — Supabase (PostgreSQL)

> Initial schema for the ThinhLoi Packaging Solution Platform.
> All tables have Row Level Security (RLS) enabled.

---

## 1. Entity Relationship Overview

> Nguồn thật: `supabase/migrations/*.sql` (14 file). Có **10 bảng**, không có `consultation_items`.

```
                    box_styles (lookup, TEXT id: rsc_a1|am_duong|mailer)
                          │  (được tham chiếu bằng chuỗi, không có FK)
                          ▼
profiles (1) ──< consultations (N) ── ai_suggested_product_id ──> products
    │                    │
    │                    │ (orders.consultation_id — đơn sinh ra từ tư vấn)
    │                    ▼
    ├──────────< orders (N) ──< order_items (N) ── product_id ──> products
    │                 │              ├── is_custom (TRUE = gia công, không trừ kho)
    │                 │              └── printing_specs JSONB (mockup_url, dieline_url, printPositionLabel)
    │                 └──< order_status_history (N)
    │
    ├──< saved_products (N)
    ├──< customer_addresses (N)          (sổ địa chỉ; 1 dòng is_default mỗi khách)
    ├──< cart_items (N) ── product_id ──> products   (kind 'stock'|'custom'; custom mang spec JSONB riêng)
    └──< reorder_templates (N)
```

`consultations` và `orders` tham chiếu `profiles` bằng `customer_id UUID REFERENCES profiles(id)`. Một số `consultations.customer_id` **NULL** (tư vấn ẩn danh — xem `docs/USER_FLOWS.md`).

---

## 2. Tables

### 2.1 profiles

Extends Supabase `auth.users`. Stores user role and contact info.

```sql
CREATE TABLE profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'customer'
    CHECK (role IN ('customer', 'sales', 'admin')),
  full_name TEXT,
  phone TEXT,
  company_name TEXT,
  address TEXT,
  default_address TEXT,        -- địa chỉ mặc định trên hồ sơ (20260919050000); /dashboard/profile đọc/ghi cột này
  tax_code TEXT,             -- Mã số thuế (B2B customers)
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- RLS
ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;

-- Customer can read own profile
CREATE POLICY "profiles_customer_select_own"
  ON profiles FOR SELECT
  USING (auth.uid() = id);

-- Sales/admin can read all profiles
CREATE POLICY "profiles_staff_select_all"
  ON profiles FOR SELECT
  USING (auth.jwt() ->> 'role' IN ('sales', 'admin'));

-- Customer can update own profile
CREATE POLICY "profiles_customer_update_own"
  ON profiles FOR UPDATE
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);
```

### 2.2 products

Shared product catalog — box types, materials, pricing rules.

```sql
CREATE TABLE products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,             -- Product code (e.g., "CTN-3L-A4")
  name TEXT NOT NULL,                     -- Product name
  description TEXT,
  category TEXT NOT NULL                  -- 'carton-3-layer', 'carton-5-layer', 'custom'
    CHECK (category IN ('carton-3-layer', 'carton-5-layer', 'corrugated', 'custom')),
  box_type TEXT NOT NULL                  -- 'regular-slotted', 'half-slotted', 'die-cut', 'custom'
    CHECK (box_type IN ('regular-slotted', 'half-slotted', 'full-overlap', 'die-cut', 'custom')),
  min_dimensions JSONB,                   -- { length: number, width: number, height: number } (cm)
  max_dimensions JSONB,                   -- { length: number, width: number, height: number } (cm)
  available_layers INT[] DEFAULT ARRAY[3,5],  -- Available carton layers
  base_price DECIMAL(12,2),              -- Base price per unit
  price_tier_min_qty INT,                -- Min quantity for this price tier
  unit TEXT NOT NULL DEFAULT 'unit',      -- 'unit', 'm2'
  stock_quantity INTEGER                  -- NULL = không theo dõi (gia công theo yêu cầu);
    CHECK (stock_quantity IS NULL OR stock_quantity >= 0),  --   NOT NULL = hàng có sẵn trong kho
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  image_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- RLS
ALTER TABLE products ENABLE ROW LEVEL SECURITY;

-- Anyone can read active products
CREATE POLICY "products_public_select"
  ON products FOR SELECT
  USING (is_active = TRUE);

-- Only admin can manage products
CREATE POLICY "products_admin_all"
  ON products FOR ALL
  USING (auth.jwt() ->> 'role' = 'admin');
```

### 2.3 consultations

AI consultation requests — customer submits product specs, AI returns recommendations.

**Status flow**: `pending → ai_processed → staff_reviewed → quoted → converted → closed`

```sql
CREATE TABLE consultations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID REFERENCES profiles(id),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'ai_processed', 'staff_reviewed', 'quoted', 'converted', 'closed')),
  -- Customer input
  product_type TEXT NOT NULL,                     -- e.g., "coffee beans", "cosmetics", "electronics"
  product_description TEXT,
  product_length DECIMAL(8,2),                    -- cm
  product_width DECIMAL(8,2),                     -- cm
  product_height DECIMAL(8,2),                    -- cm
  product_weight DECIMAL(8,2),                    -- grams
  quantity_per_box INT,                           -- Items per box  (⚠️ form UI đã bỏ field này — schema vẫn giữ)
  desired_quantity INT,                           -- Number of boxes needed
  -- Extra carton-spec inputs (migration 20260910000000)
  preferred_layers INT,                           -- Khách gợi ý số lớp (nullable — AI tự quyết)
  flute_type TEXT,
  has_design_file BOOLEAN,
  purchase_frequency TEXT
    CHECK (purchase_frequency IN ('once', 'periodic', 'continuous') OR purchase_frequency IS NULL),
  box_style TEXT                                  -- Kiểu thùng khách chọn (20260910010000,
    CHECK (box_style IN ('rsc_a1','am_duong','mailer') OR box_style IS NULL),   -- thu hẹp ở 20260913000000)
  has_printing BOOLEAN NOT NULL DEFAULT FALSE,
  printing_notes TEXT,
  print_faces TEXT
    CHECK (print_faces IN ('2_main', '4_sides', '1_top') OR print_faces IS NULL),
  logo_url TEXT,                                  -- Uploaded logo/design file (Supabase Storage)
  reference_image_url TEXT,                       -- Reference image
  -- Print mockup assets (migration 20260915000000)
  mockup_url TEXT,                                -- AI mockup image (Cloudinary)
  dieline_url TEXT,                               -- Die-cut SVG with printed artwork (Cloudinary)
  mockup_requests INT NOT NULL DEFAULT 0,          -- Chi phí gen đã dùng, chặn lặp API
  budget DECIMAL(12,2),
  delivery_deadline DATE,
  notes TEXT,
  -- AI output
  ai_recommendation JSONB,                        -- Full AI recommendation object
  ai_suggested_product_id UUID REFERENCES products(id),
  ai_suggested_dimensions JSONB,                  -- { length, width, height }
  ai_suggested_layers INT,
  ai_confidence DECIMAL(4,3),                    -- 0.000 to 1.000
  ai_processed_at TIMESTAMPTZ,
  -- Sales
  sales_notes TEXT,
  assigned_to UUID REFERENCES profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes
CREATE INDEX idx_consultations_customer ON consultations(customer_id);
CREATE INDEX idx_consultations_status ON consultations(status);
CREATE INDEX idx_consultations_assigned ON consultations(assigned_to);

-- RLS
ALTER TABLE consultations ENABLE ROW LEVEL SECURITY;

-- Customer can see own consultations
CREATE POLICY "consultations_customer_select_own"
  ON consultations FOR SELECT
  USING (auth.uid() = customer_id);

-- Anyone can insert (anonymous consultation allowed)
CREATE POLICY "consultations_public_insert"
  ON consultations FOR INSERT
  WITH CHECK (true);

-- Customer can update own (limited fields)
CREATE POLICY "consultations_customer_update_own"
  ON consultations FOR UPDATE
  USING (auth.uid() = customer_id)
  WITH CHECK (auth.uid() = customer_id);

-- Sales/admin can see/manage all
CREATE POLICY "consultations_staff_select_all"
  ON consultations FOR SELECT
  USING (auth.jwt() ->> 'role' IN ('sales', 'admin'));

CREATE POLICY "consultations_staff_update_all"
  ON consultations FOR UPDATE
  USING (auth.jwt() ->> 'role' IN ('sales', 'admin'));
```

### 2.4 orders

Customer orders.

**Status flow**: `pending → staff_review → confirmed → deposit_paid (if over threshold) → production → completed → delivering → delivered → cancelled`

```sql
CREATE TABLE orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_code TEXT NOT NULL UNIQUE,                -- Human-readable: "ORD-20260901-001"
  customer_id UUID NOT NULL REFERENCES profiles(id),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN (
      'pending',          -- Awaiting staff review
      'staff_review',     -- Staff is reviewing
      'confirmed',        -- Staff confirmed price, customer agreed
      'deposit_paid',     -- Deposit received (if over threshold)
      'production',       -- In production
      'completed',        -- Produced
      'delivering',       -- Handed to carrier, on the way to customer
      'delivered',        -- Customer confirmed receipt (or staff closed it out)
      'cancelled'         -- Cancelled at any stage
    )),
  consultation_id UUID REFERENCES consultations(id),
  -- Pricing
  total_amount DECIMAL(14,2),
  deposit_amount DECIMAL(14,2),
  deposit_threshold DECIMAL(14,2) DEFAULT 5000000,  -- Orders above this require deposit
  payment_method TEXT DEFAULT 'cod'
    CHECK (payment_method IN ('cod', 'bank_transfer')),  -- bank_transfer thi hành qua PayOS
  payment_status TEXT DEFAULT 'unpaid'
    CHECK (payment_status IN ('unpaid', 'deposit_paid', 'paid')),
  payos_amount DECIMAL(14,2),                        -- Số tiền của link PayOS đang mở (cọc hoặc toàn bộ)
  contact_name TEXT,                                 -- Customer contact info
  contact_phone TEXT,
  contact_email TEXT,
  delivery_method TEXT DEFAULT 'pickup',
  delivery_address TEXT,
  delivery_fee DECIMAL(12,2) DEFAULT 0,
  expected_production_date DATE,
  expected_delivery_date DATE,
  stock_deducted BOOLEAN NOT NULL DEFAULT FALSE,  -- Cờ idempotency cho deduct_order_stock (migration 20260919000000)
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes
CREATE INDEX idx_orders_customer ON orders(customer_id);
CREATE INDEX idx_orders_status ON orders(status);
CREATE INDEX idx_orders_code ON orders(order_code);

-- RLS
ALTER TABLE orders ENABLE ROW LEVEL SECURITY;

-- Customer can see own orders
CREATE POLICY "orders_customer_select_own"
  ON orders FOR SELECT
  USING (auth.uid() = customer_id);

-- Sales/admin can see all
CREATE POLICY "orders_staff_select_all"
  ON orders FOR SELECT
  USING (auth.jwt() ->> 'role' IN ('sales', 'admin'));

-- Sales/admin can update
CREATE POLICY "orders_staff_update_all"
  ON orders FOR UPDATE
  USING (auth.jwt() ->> 'role' IN ('sales', 'admin'));
```

### 2.5 order_items

Line items within an order.

```sql
CREATE TABLE order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id UUID REFERENCES products(id),
  -- Snapshot of product at time of order
  product_name TEXT NOT NULL,
  product_code TEXT NOT NULL,
  dimensions JSONB NOT NULL,                     -- { length, width, height, layers }
  printing_specs JSONB,                          -- { hasPrinting, printPosition, printPositionLabel, logoUrl/fileUrl, dielineUrl, dielineName, mockupUrl }
  quantity INT NOT NULL,
  unit_price DECIMAL(12,2) NOT NULL,
  subtotal DECIMAL(14,2) NOT NULL,
  is_custom BOOLEAN NOT NULL DEFAULT FALSE,      -- TRUE = gia công theo yêu cầu; product_id chỉ là neo giá → RPC kho bỏ qua
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- RLS
ALTER TABLE order_items ENABLE ROW LEVEL SECURITY;

-- Inherit from orders
CREATE POLICY "order_items_customer_select"
  ON order_items FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM orders
      WHERE orders.id = order_items.order_id
      AND orders.customer_id = auth.uid()
    )
  );

CREATE POLICY "order_items_staff_select_all"
  ON order_items FOR SELECT
  USING (auth.jwt() ->> 'role' IN ('sales', 'admin'));
```

### 2.6 order_status_history

Audit log for order status changes.

```sql
CREATE TABLE order_status_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  from_status TEXT,
  to_status TEXT NOT NULL,
  changed_by UUID REFERENCES profiles(id),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- RLS
ALTER TABLE order_status_history ENABLE ROW LEVEL SECURITY;

-- Same as orders
CREATE POLICY "order_status_history_select"
  ON order_status_history FOR SELECT
  USING (
    auth.uid() IN (
      SELECT customer_id FROM orders WHERE id = order_id
    ) OR auth.jwt() ->> 'role' IN ('sales', 'admin')
  );

CREATE POLICY "order_status_history_staff_insert"
  ON order_status_history FOR INSERT
  WITH CHECK (auth.jwt() ->> 'role' IN ('sales', 'admin'));
```

### 2.7 saved_products

Customer's saved/customized product specs for quick reorder.

```sql
CREATE TABLE saved_products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  name TEXT NOT NULL,                            -- Customer's label: "Coffee box A4"
  product_id UUID REFERENCES products(id),
  custom_dimensions JSONB,                       -- { length, width, height, layers, fluteType, quantity }
  printing_specs JSONB,                          -- { hasPrinting, printPositionLabel, mockupUrl, dielineUrl }
  logo_url TEXT,
  notes TEXT,
  box_style_id TEXT,                             -- kiểu thùng đã lưu (rsc_a1 | am_duong | mailer) — mig 20260919030000
  source_consultation_id UUID REFERENCES consultations(id) ON DELETE SET NULL, -- provenance: phiên tư vấn sinh ra mẫu
  last_ordered_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(customer_id, name)
);

-- RLS
ALTER TABLE saved_products ENABLE ROW LEVEL SECURITY;

CREATE POLICY "saved_products_customer_all"
  ON saved_products FOR ALL
  USING (auth.uid() = customer_id);
```

> "Lưu làm mẫu" từ kết quả tư vấn AI → `POST /api/saved-products` (đăng nhập bắt buộc); import vào `/dashboard/custom` qua `GET /api/saved-products`. Data access: `src/lib/data/saved-products.ts` (admin client + lọc `customer_id`, 23505 trùng tên → 409). Lưu kèm gán `consultations.customer_id` cho tư vấn ẩn danh.

### 2.8 reorder_templates

Quick reorder presets for B2B customers.

```sql
CREATE TABLE reorder_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  name TEXT NOT NULL,                            -- "Monthly coffee box order"
  saved_product_id UUID REFERENCES saved_products(id),
  default_quantity INT NOT NULL,
  auto_reorder BOOLEAN DEFAULT FALSE,            -- Auto reorder when stock runs low
  reminder_days INT,                             -- Days before reorder reminder
  is_active BOOLEAN DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- RLS
ALTER TABLE reorder_templates ENABLE ROW LEVEL SECURITY;

CREATE POLICY "reorder_templates_customer_all"
  ON reorder_templates FOR ALL
  USING (auth.uid() = customer_id);
```

### 2.9 box_styles

Lookup table cho 3 kiểu thùng. Source của ảnh preview/mockup hiển thị trong form tư vấn và khi enrich kết quả AI.

```sql
CREATE TABLE public.box_styles (
  id TEXT PRIMARY KEY,             -- 'rsc_a1' | 'am_duong' | 'mailer'
  label TEXT NOT NULL,
  preview_url TEXT NOT NULL,       -- ảnh preview kiểu thùng (hover card) — Cloudinary
  mockup_url TEXT NOT NULL,        -- ảnh mockup thành phẩm — Cloudinary
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- RLS
ALTER TABLE public.box_styles ENABLE ROW LEVEL SECURITY;
CREATE POLICY "box_styles_public_select" ON public.box_styles FOR SELECT
  USING (is_active = TRUE);
CREATE POLICY "box_styles_admin_all" ON public.box_styles FOR ALL
  USING (auth.jwt() ->> 'role' = 'admin');
```

Seed: 3 dòng (`rsc_a1`, `am_duong`, `mailer`), `ON CONFLICT (id) DO NOTHING`.
`consultations.box_style` có CHECK constraint khớp đúng 3 id này — thêm kiểu thùng mới thì phải sửa constraint luôn.

> Data access: `src/lib/data/boxes.ts` (`getBoxStyles()`, `getBoxStyleMap()`) — có **fallback static** khớp seed, nên app vẫn chạy khi chưa push migration.
> Mapping sang engine khuôn bế: `BOX_STYLE_TO_DIELINE` (`rsc_a1→rsc`, `am_duong→telescope`, `mailer→mailer`) trong `src/lib/dieline/index.ts`.

---

### 2.10 cart_items

Giỏ hàng theo user (migration `20260919000000` + `20260919020000` + `20260919055000`). Đăng nhập bắt buộc. Hai loại dòng: `kind='stock'` cộng dồn mỗi SKU, `kind='custom'` luôn là dòng riêng vì mỗi quy cách một line.

```sql
CREATE TABLE public.cart_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'stock' CHECK (kind IN ('stock','custom')),
  custom JSONB,                        -- quy cách dòng custom: { length,width,height,layers,boxStyleId,productName,productCode,notes }
  saved_product_id UUID REFERENCES saved_products(id) ON DELETE SET NULL,
  quantity INT NOT NULL CHECK (quantity > 0),
  has_printing BOOLEAN NOT NULL DEFAULT FALSE,
  printing_specs JSONB,                 -- { hasPrinting, printPosition, printPositionLabel, logoUrl/fileUrl, dielineUrl, dielineName, mockupUrl }
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT cart_items_custom_needs_specs CHECK (kind <> 'custom' OR custom IS NOT NULL)
);
-- UNIQUE partial: cart_items_stock_key ON (customer_id, product_id) WHERE kind = 'stock'
--   (20260919055000 thay cho cart_items_customer_product_key; upsertCartItem vẫn dựa 23505 để retry)

ALTER TABLE public.cart_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY "cart_items_customer_all" ON public.cart_items FOR ALL
  USING (auth.uid() = customer_id) WITH CHECK (auth.uid() = customer_id);
```

> `product_id` **NOT NULL cho cả hai kind**: custom không có bảng giá riêng nên bắt buộc neo vào `products.base_price` (staff chốt lại ở `staff_review`). `assertAnchor()` từ chối sản phẩm không tồn tại/không active.

> Data access: `src/lib/data/cart.ts` (admin client + lọc `customer_id` tường minh, theo quy ước `orders.ts`) và `src/lib/data/cart-add.ts` (điều phối 3 nhánh thêm custom: consultation / mẫu đã lưu / tự nhập). API: `/api/cart`, `/api/cart/[id]`, `/api/cart/count`, `/api/checkout`.

### 2.11 FUNCTION deduct_order_stock(p_order_id UUID)

Trừ tồn kho khi staff chốt đơn (`PATCH /api/orders/[id]/status` → `confirmed`). plpgsql, `search_path = public`, chỉ `service_role` được execute (migration `20260919010000`).

- Idempotency: `SELECT ... FOR UPDATE` trên dòng orders + cờ `orders.stock_deducted` → bấm duyệt hai lần không trừ hai lần.
- Oversell guard: `UPDATE products SET stock_quantity = stock_quantity - qty WHERE stock_quantity >= qty`; không match → `RAISE 'insufficient stock...'` → rollback toàn bộ → route hoàn tác status về cũ và trả 409.
- JOIN lọc `p.stock_quantity IS NOT NULL AND NOT oi.is_custom` (migration `20260919060000`): dòng gia công có `product_id` chỉ để neo giá, không được trừ kho SKU đó.

### 2.12 FUNCTION restock_order(p_order_id UUID)

Đối xứng với `deduct_order_stock` — hoàn tồn kho khi đơn bị **hủy sau khi đã chốt** (`PATCH …/status` → `cancelled`, migration `20260919040000`, cùng `20260919060000` bổ sung `AND NOT oi.is_custom`). Cũng `SECURITY DEFINER`, chỉ `service_role` execute.

- No-op khi `stock_deducted IS DISTINCT FROM TRUE` (chưa từng trừ → không có gì để hoàn; chạy lại lần 2 cũng thế).
- Cộng trả `stock_quantity += qty` cho từng dòng hàng kho, rồi reset `stock_deducted = FALSE`.

### 2.13 customer_addresses

Sổ địa chỉ của khách — khỏi nhập lại thông tin giao hàng mỗi lần đặt (migration `20260919050000`).

```sql
CREATE TABLE public.customer_addresses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  label TEXT NOT NULL CHECK (char_length(label) BETWEEN 1 AND 60),  -- "Công ty", "Nhà riêng"
  recipient_name TEXT NOT NULL,
  phone TEXT NOT NULL CHECK (phone ~ '^[0-9]{10}$'),
  email TEXT,
  address TEXT NOT NULL,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- Một default mỗi khách, chặn ở DB:
CREATE UNIQUE INDEX customer_addresses_one_default
  ON public.customer_addresses (customer_id) WHERE is_default;
CREATE INDEX customer_addresses_customer ON public.customer_addresses(customer_id);

ALTER TABLE public.customer_addresses ENABLE ROW LEVEL SECURITY;
CREATE POLICY "customer_addresses_customer_all" ON public.customer_addresses FOR ALL
  USING (auth.uid() = customer_id) WITH CHECK (auth.uid() = customer_id);
```

> Không backfill trong migration. `ensureDefaultAddress()` (`src/lib/data/addresses.ts`) dựng một dòng từ `profiles.full_name/phone/default_address` + email của auth khi khách mở checkout mà chưa có địa chỉ nào.
> Checkout **không nhận text địa chỉ từ client**: `getAddressForCheckout(customerId, addressId?)` đọc DB rồi mới ghi snapshot vào `orders.contact_*` / `delivery_address`.
> API: `/api/addresses` (GET list, POST = ensureDefault), `/api/addresses/[id]` (PATCH update|set-default, DELETE). UI: `src/components/checkout/address-picker.tsx` + `address-form-modal.tsx`.

### 2.14 FUNCTION bump_site_metric(p_metric_key TEXT)

Bộ đếm lượt truy cập trang phía khách, hiển thị ở staff dashboard (migration `20261207000000`).

```sql
CREATE TABLE public.site_metrics (
  metric_key   TEXT PRIMARY KEY,
  metric_value BIGINT NOT NULL DEFAULT 0,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

Không log từng lượt — dashboard chỉ cần tổng, nên một dòng key/value + `INSERT ... ON CONFLICT DO UPDATE` là đủ và đọc tốn đúng một row.

- `SECURITY DEFINER`, ghim `search_path`, `REVOKE EXECUTE ... FROM PUBLIC, anon, authenticated` → chỉ `service_role` gọi được (anon key nằm trong bundle trình duyệt, xem `20261012000000`).
- `FORCE ROW LEVEL SECURITY`, **không có policy** → anon đọc ra 0 dòng.
- Seed `page_views = 306` (`ON CONFLICT DO NOTHING`, push lại không dồn số).

> Bump: `src/middleware.ts` gọi `bumpPageView()` cho `GET` khớp `isPublicPagePath()` (`src/lib/data/site-metrics.ts`) — chỉ `/(public)` (`/`, `/shop`, `/consultation/*`, `/order`, `/pricing`, `/about`, `/dieline-lab`). Ngoài ra bỏ request RSC (`isRscRequest()`: header `Next-Router-State-Tree` hoặc param `_rsc`) — App Router bắn chúng cho client navigation + `<Link prefetch>` tới đúng path trang, không lọc thì một lượt refresh đếm thành 5+. `try/catch` nuốt lỗi để DB chết không làm hỏng trang khách.
> Đọc: `getPageViews()` trong `src/app/(staff)/staff/page.tsx` → card "Lượt truy cập".
> Self-check: `npx tsx scripts/site-metrics-selfcheck.mts`.

---

## 3. File Storage — HAI đường, đừng nhầm

Ảnh trong app nằm ở hai nơi khác nhau, tùy file do ai tạo ra:

### 3.1 Supabase Storage — file do USER upload

Qua `POST /api/upload` (`src/app/api/upload/route.ts`), route này **yêu cầu đã đăng nhập**.

| Bucket | Visibility | Purpose (upload purpose) |
|---|---|---|
| `logos` | Public (read) | `logo`, `reference`, `dieline` — logo/app thiết kế khách tải lên, và file khuôn bế SVG khách tự dựng |
| `order-files` | Signed URL, hết hạn 1h | `payment-proof`, `order-file` — cần `orderId` |

Giới hạn: 5–10MB tùy purpose, whitelist MIME + phần mở rộng. `logos` cho phép cả `image/svg+xml`.

> ⚠️ Hai bucket này **không** được tạo tay — migration `20261006010000_create_storage_buckets`
> tạo chúng bằng `INSERT ... ON CONFLICT DO NOTHING` (trước đó `storage.buckets` rỗng nên
> **mọi** lần upload đều 500 `Bucket not found`, không riêng gì SVG). Không cấp policy nào cho
> `storage.objects`: ghi qua `service_role` (bỏ qua RLS), đọc công khai qua endpoint
> `/object/public/`, `order-files` đọc bằng signed URL — cả ba đường đều không đi qua RLS.

> ⚠️ SVG trong bucket public là vector stored-XSS **khi mở URL trực tiếp**. Mọi chỗ trong app
> render nó qua `<img>` (script không chạy ở ngữ cảnh đó) — không bao giờ đưa file khách tải lên
> vào `dangerouslySetInnerHTML`.

### 3.2 Cloudinary — ảnh do SERVER sinh ra

Mockup in + khuôn bế có hình in **không** đi qua `/api/upload`, không nằm trong Supabase Storage. Server upload trực tiếp bằng `src/lib/cloudinary/upload.ts` và lưu URL vào `consultations.mockup_url` / `dieline_url`, sau đó hand-off sang `order_items.printing_specs`.

| Chế độ | Điều kiện | Hành vi |
|---|---|---|
| **Signed** (mặc định) | có `CLOUDINARY_CLOUD_NAME/API_KEY/API_SECRET` | HMAC-SHA1 trên `folder/public_id/timestamp`, `overwrite=true` |
| **Unsigned** | đặt thêm `CLOUDINARY_UPLOAD_PRESET` | Gửi preset, không ký — đường vòng cho lỗi 401 ở tài khoản Cloudinary mới |

Thiếu cấu hình → `CloudinaryNotConfigured` → `/api/ai/mockup` trả **503**, UI ẩn tính năng mockup và **không** chặn đặt hàng.

> ⚠️ Ảnh preview của `box_styles` và ảnh AI sinh ra đang display bằng `<img>` thô, không phải `next/image`: `next.config.mjs` mới whitelist `picsum.photos` trong `images.remotePatterns`. Muốn dùng `next/image` thì thêm `res.cloudinary.com` (và host Supabase) vào trước.

---

## 4. Realtime Subscriptions

> **CHƯA BẬT / CHƯA DÙNG.** Không có đoạn code nào trong `src/` tạo Supabase realtime channel. Bảng dưới là **định hướng**, không phải hiện trạng.

| Table | Reason |
|---|---|
| `orders` | Customer sees status updates live |
| `order_status_history` | Status change feed |
| `consultations` | Sales team sees new consultations |

Hiện tại UI cập nhật trạng thái bằng **refetch khi load trang** (Server Components + `loading.tsx` skeletons).

---

## 5. Initial Seed Data

```sql
-- Default product catalog
INSERT INTO products (code, name, category, box_type, description, base_price, unit) VALUES
  ('CTN-3L-SM',  'Carton 3 lớp — Nhỏ',    'carton-3-layer', 'regular-slotted', '20x15x10cm, phù hợp mỹ phẩm, phụ kiện',  3000, 'unit'),
  ('CTN-3L-MD',  'Carton 3 lớp — Vừa',    'carton-3-layer', 'regular-slotted', '35x25x20cm, phù hợp thực phẩm, quà tặng',  5000, 'unit'),
  ('CTN-3L-LG',  'Carton 3 lớp — Lớn',    'carton-3-layer', 'regular-slotted', '50x40x30cm, phù hợp giày dép, quần áo',   8000, 'unit'),
  ('CTN-5L-MD',  'Carton 5 lớp — Vừa',    'carton-5-layer', 'regular-slotted', '40x30x25cm, phù hợp hàng nặng, điện tử',   12000, 'unit'),
  ('CTN-5L-LG',  'Carton 5 lớp — Lớn',    'carton-5-layer', 'regular-slotted', '60x40x40cm, phù hợp hàng cồng kềnh',       18000, 'unit'),
  ('CTN-5L-XL',  'Carton 5 lớp — Cỡ lớn', 'carton-5-layer', 'full-overlap',    '80x60x50cm, phù hợp hàng xuất khẩu',         25000, 'unit');
```

---

## 6. Migration Strategy

All schema & seed changes go through Supabase migrations. Never edit the DB directly.

```bash
# Create a new migration
npx supabase migration new <migration-name>
# → creates supabase/migrations/<timestamp>_<name>.sql

# Apply pending migrations to linked cloud project
npx supabase db push

# Reset local DB (migrations + seed)
npx supabase db reset
```

### Workflow

| Scenario | Command |
|----------|---------|
| Schema change | `npx supabase migration new <name>` → edit file → `npx supabase db push` |
| Seed data change | Edit or add migration → `npx supabase db push` |
| New team member | `npx supabase link --project-ref <ref>` → `npx supabase db push` |