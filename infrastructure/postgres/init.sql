-- ============================================================================
-- AdServe Pro - PostgreSQL Initialization Script
-- Run this script to initialize the database
-- ============================================================================

-- Create extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pg_trgm";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Enable TimescaleDB if available
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'timescaledb') THEN
        CREATE EXTENSION IF NOT EXISTS timescaledb;
    END IF;
END
$$;

-- Create database user (if running manually)
-- CREATE USER adserve WITH PASSWORD 'adserve_secret';
-- GRANT ALL PRIVILEGES ON DATABASE adserve_db TO adserve;

-- Grant schema permissions
GRANT ALL ON SCHEMA public TO adserve;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO adserve;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO adserve;

-- Create indexes for common queries (add more as needed)
-- These will be created by Prisma migrations, but shown here for reference

-- Performance settings for production
-- ALTER SYSTEM SET shared_buffers = '256MB';
-- ALTER SYSTEM SET effective_cache_size = '768MB';
-- ALTER SYSTEM SET maintenance_work_mem = '64MB';
-- ALTER SYSTEM SET checkpoint_completion_target = 0.7;
-- ALTER SYSTEM SET wal_buffers = '16MB';
-- ALTER SYSTEM SET default_statistics_target = 100;
-- ALTER SYSTEM SET random_page_cost = 1.1;
-- ALTER SYSTEM SET effective_io_concurrency = 200;
-- ALTER SYSTEM SET work_mem = '16MB';
-- ALTER SYSTEM SET min_wal_size = '1GB';
-- ALTER SYSTEM SET max_wal_size = '4GB';
-- ALTER SYSTEM SET max_worker_processes = 4;
-- ALTER SYSTEM SET max_parallel_workers_per_gather = 2;
-- ALTER SYSTEM SET max_parallel_workers = 4;
-- ALTER SYSTEM SET max_parallel_maintenance_workers = 2;

-- Log statement for verification
DO $$
BEGIN
    RAISE NOTICE 'AdServe Pro database initialization complete';
END
$$;
