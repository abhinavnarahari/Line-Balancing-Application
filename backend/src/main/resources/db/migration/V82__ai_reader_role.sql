-- V82: Read-only database role for the Made2Balance AI assistant.
-- The assistant answers questions by running SELECT queries; each one runs inside a read-only transaction under this
-- role, so PostgreSQL itself refuses writes and any table not granted below (user accounts and password hashes,
-- chat history, audit and activity logs, attachments, schema history). Operators' age is not granted either.
-- Additive: creates a role and grants; no table or data changes. Tables missing in a database are skipped. If the
-- database user may not create roles, the migration still succeeds and the assistant's data queries stay disabled.
DO $$
DECLARE
    t TEXT;
    readable TEXT[] := ARRAY[
        'attendance_records', 'balance_station_operations', 'balance_workstations', 'bulletin_lines', 'bulletin_styles',
        'capacity_plans', 'hourly_production_entries', 'job_orders', 'line_day_outputs', 'line_design_machines',
        'line_designs', 'line_losses', 'line_plan_assignments', 'line_plans', 'machines', 'mrp_lines', 'notifications',
        'operation_affinities', 'operation_bulletins', 'operations', 'operator_allocation_assignments',
        'operator_allocation_assumptions', 'operator_allocation_bottlenecks', 'operator_allocation_line_results',
        'operator_allocation_runs', 'operator_allocation_scenarios', 'operator_machine_qualifications',
        'operator_performance_logs', 'operator_station_placements', 'optimization_recommendations', 'order_size_lines',
        'orders', 'piece_production_logs', 'planning_holidays', 'planning_months', 'planning_releases',
        'production_plan_entries', 'sap_style_outputs', 'sewing_lines', 'shift_assignments', 'shifts', 'sizes',
        'skill_assessments', 'skill_matrix_history', 'styles'];
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'm2b_ai_reader') THEN
        CREATE ROLE m2b_ai_reader NOLOGIN;
    END IF;
    EXECUTE format('GRANT m2b_ai_reader TO %I', current_user);
    GRANT USAGE ON SCHEMA public TO m2b_ai_reader;
    FOREACH t IN ARRAY readable LOOP
        IF to_regclass('public.' || t) IS NOT NULL THEN
            EXECUTE format('GRANT SELECT ON public.%I TO m2b_ai_reader', t);
        END IF;
    END LOOP;
    IF to_regclass('public.operators') IS NOT NULL THEN
        GRANT SELECT (id, employee_id, name, gender, department, joining_date, active, role, created_at, updated_at)
            ON public.operators TO m2b_ai_reader;
    END IF;
EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'Made2Balance AI reader role not created (%); the assistant''s data queries stay disabled.', SQLERRM;
END $$;
