-- Bộ đếm lượt truy cập trang phía khách (hiển thị ở staff dashboard).
--
-- Một dòng counter nguyên tử, không phải bảng log từng lượt: dashboard chỉ cần
-- tổng, nên khỏi cần giữ history (upsert + RETURNING đủ, đọc 1 dòng).
--
-- Khởi điểm 306 — app đã có traffic trước khi bật counter, cộng dồn thủ công.

CREATE TABLE IF NOT EXISTS public.site_metrics (
  metric_key   TEXT PRIMARY KEY,
  metric_value BIGINT NOT NULL DEFAULT 0,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Không policy nào → anon/authenticated đọc được 0 dòng. Chỉ service_role (route
-- handler / middleware) truy cập, force để chắc kể cả khi query bằng service_role.
ALTER TABLE public.site_metrics ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.site_metrics FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.site_metrics FROM anon, authenticated;

-- Bump +1 và trả về giá trị mới. An toàn khi hai request đồng thời nhờ
-- ON CONFLICT — không đọc-ghi-đè lẫn nhau.
CREATE OR REPLACE FUNCTION public.bump_site_metric(p_metric_key TEXT)
RETURNS BIGINT
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  INSERT INTO site_metrics (metric_key, metric_value, updated_at)
  VALUES (p_metric_key, 1, now())
  ON CONFLICT (metric_key)
    DO UPDATE SET metric_value = site_metrics.metric_value + 1,
                  updated_at   = now()
  RETURNING site_metrics.metric_value;
$$;

-- Supabase cấp EXECUTE cho anon/authenticated bằng ALTER DEFAULT PRIVILEGES lúc
-- CREATE FUNCTION — revoke PUBLIC một mình không gỡ được grant tường minh đó
-- (xem 20261012000000). anon key nằm trong bundle trình duyệt, nên để hở là
-- ai cũng bump được.
REVOKE EXECUTE ON FUNCTION public.bump_site_metric(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bump_site_metric(TEXT) TO service_role;

COMMENT ON TABLE public.site_metrics IS 'Counter dạng key/value cho staff dashboard';
COMMENT ON FUNCTION public.bump_site_metric(TEXT) IS 'Tăng counter 1 và trả giá trị mới; chỉ service_role';

INSERT INTO public.site_metrics (metric_key, metric_value)
VALUES ('page_views', 306)
ON CONFLICT (metric_key) DO NOTHING;
