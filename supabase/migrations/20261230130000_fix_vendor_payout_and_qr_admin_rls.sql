-- Allow active Rivo admins to create vendor settlement rows.
-- Row access remains restricted by the existing vendor_settlements_active_admin_all policy.
GRANT INSERT ON TABLE public.vendor_settlements TO authenticated;

-- Admin settlement and vendor management screens need to list existing vendor QR uploads.
-- Vendor ownership policies remain unchanged; this adds read-only access for active admins.
DROP POLICY IF EXISTS "Rivo admins can view vendor payment QR objects" ON storage.objects;
CREATE POLICY "Rivo admins can view vendor payment QR objects"
ON storage.objects
FOR SELECT
TO authenticated
USING (
  bucket_id = 'vendor-QR'
  AND (SELECT public.is_active_rivo_admin())
);
