-- Ensure wms_events_id_seq and billable_charges_id_seq are owned by their columns
-- so pg_get_serial_sequence() and reset_all_sequences() include both tables.

ALTER SEQUENCE wms_events_id_seq OWNED BY wms_events.id;
ALTER SEQUENCE billable_charges_id_seq OWNED BY billable_charges.id;
