-- indexes-down.sql
-- Menghapus seluruh 14 index tambahan untuk mengembalikan skema ke kondisi baseline Laravel.
-- Jalankan hanya saat seluruh index pada file indexes-up.sql memang terpasang.

-- Tabel users
ALTER TABLE `users` DROP INDEX `idx_users_deleted`;

-- Tabel activities
ALTER TABLE `activities` DROP INDEX `idx_activities_deleted_date`;
ALTER TABLE `activities` DROP INDEX `idx_activities_code_deleted`;

-- Tabel organizations
ALTER TABLE `organizations` DROP INDEX `idx_organizations_internal_deleted`;

-- Tabel participants
ALTER TABLE `participants` DROP INDEX `idx_participants_activity_deleted`;
ALTER TABLE `participants` DROP INDEX `idx_participants_activity_scanned`;
ALTER TABLE `participants` DROP INDEX `idx_participants_org_deleted`;
ALTER TABLE `participants` DROP INDEX `idx_participants_qr_deleted`;
ALTER TABLE `participants` DROP INDEX `idx_participants_deleted`;
ALTER TABLE `participants` DROP INDEX `idx_participants_export_cursor`;
ALTER TABLE `participants` DROP INDEX `idx_participants_deleted_jabatan`;
ALTER TABLE `participants` DROP INDEX `idx_participants_deleted_scanned`;

-- Tabel organization_limits
ALTER TABLE `organization_limits` DROP INDEX `idx_organization_limits_activity_deleted`;

-- Tabel links
ALTER TABLE `links` DROP INDEX `idx_links_deleted`;
