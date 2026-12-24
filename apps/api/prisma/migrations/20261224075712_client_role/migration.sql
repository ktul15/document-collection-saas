-- Commit the enum value before the next migration uses it in a CHECK.
ALTER TYPE "membership_role" ADD VALUE 'CLIENT';
