-- Dock conflict lookups and unbilled billing summary tiles
CREATE INDEX IF NOT EXISTS idx_appointments_warehouse_date_door_status
  ON appointments (warehouse_id, date, door, status);

CREATE INDEX IF NOT EXISTS idx_appointments_notes_trgm
  ON appointments USING GIN (notes gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_projects_unbilled_warehouse
  ON projects (warehouse_id)
  WHERE billed_manually = FALSE
    AND (invoice_detail IS NULL OR invoice_detail = '');

CREATE INDEX IF NOT EXISTS idx_trucking_unbilled_warehouse
  ON trucking (warehouse_id)
  WHERE billed_manually = FALSE
    AND (invoice_detail IS NULL OR invoice_detail = '');