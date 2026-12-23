ALTER TABLE "finding" DROP CONSTRAINT "finding_evidence_check";--> statement-breakpoint
ALTER TABLE "finding" ADD CONSTRAINT "finding_evidence_check" CHECK (case "finding"."evidence"
        when 'confirmed' then length(trim("finding"."tool")) > 0 and num_nulls("finding"."tool", "finding"."measured_at", "finding"."parameters", "finding"."raw_response_id") = 0 and num_nonnulls("finding"."confirmed_by", "finding"."missing_access") = 0
        when 'hypothesis' then length(trim("finding"."confirmed_by")) > 0 and "finding"."confirmed_by" is not null and num_nonnulls("finding"."tool", "finding"."measured_at", "finding"."parameters", "finding"."raw_response_id", "finding"."missing_access") = 0
        when 'needs_access' then length(trim("finding"."missing_access")) > 0 and "finding"."missing_access" is not null and num_nonnulls("finding"."tool", "finding"."measured_at", "finding"."parameters", "finding"."raw_response_id", "finding"."confirmed_by") = 0
        else false end);