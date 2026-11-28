-- indexes-up.sql
-- Menambahkan indeks performa optimasi perancangan ulang untuk pengujian NestJS.
-- Membuat kondisi NestJS dengan 14 index tambahan yang sama dengan konfigurasi backend.
-- Kondisi baseline Laravel diukur tanpa 14 index tambahan ini.
-- Faktor indeks menyatu dengan perbedaan arsitektur/framework (confounding variable) dan dibahas di BAB IV.

-- Tabel users
ALTER TABLE `users` ADD INDEX `idx_users_deleted` (`deleted_at`);

-- Tabel activities
ALTER TABLE `activities` ADD INDEX `idx_activities_deleted_date` (`deleted_at`, `date`);
ALTER TABLE `activities` ADD INDEX `idx_activities_code_deleted` (`code_url`, `deleted_at`);

-- Tabel organizations
ALTER TABLE `organizations` ADD INDEX `idx_organizations_internal_deleted` (`internal`, `deleted_at`);

-- Tabel participants
ALTER TABLE `participants` ADD INDEX `idx_participants_activity_deleted` (`activity_id`, `deleted_at`);
ALTER TABLE `participants` ADD INDEX `idx_participants_activity_scanned` (`activity_id`, `scanned_at`);
ALTER TABLE `participants` ADD INDEX `idx_participants_org_deleted` (`organization_id`, `deleted_at`);
ALTER TABLE `participants` ADD INDEX `idx_participants_qr_deleted` (`qr_code`, `deleted_at`);
ALTER TABLE `participants` ADD INDEX `idx_participants_deleted` (`deleted_at`);
ALTER TABLE `participants` ADD INDEX `idx_participants_export_cursor` (`activity_id`, `deleted_at`, `updated_at`);
ALTER TABLE `participants` ADD INDEX `idx_participants_deleted_jabatan` (`deleted_at`, `jabatan`);
ALTER TABLE `participants` ADD INDEX `idx_participants_deleted_scanned` (`deleted_at`, `scanned_at`);

-- Tabel organization_limits
ALTER TABLE `organization_limits` ADD INDEX `idx_organization_limits_activity_deleted` (`activity_id`, `deleted_at`);

-- Tabel links
ALTER TABLE `links` ADD INDEX `idx_links_deleted` (`deleted_at`);
