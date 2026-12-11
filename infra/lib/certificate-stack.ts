import { Stack, StackProps, aws_certificatemanager as acm, aws_route53 as route53 } from 'aws-cdk-lib';
import { Construct } from 'constructs';
import type { CustomDomain } from './custom-domain';

/** CloudFront only uses ACM certificates from this region. */
export const CERTIFICATE_REGION = 'us-east-1';

export interface CertificateStackProps extends StackProps {
  readonly customDomain: CustomDomain;
}

/**
 * T033: the certificate for the apex and `www.` (DNS validation), in its own stack in us-east-1,
 * because PortfolioStack lives in us-east-2. PortfolioStack reads `certificate` through
 * `crossRegionReferences`, CDK's replacement for the deprecated DnsValidatedCertificate: the
 * certificate is a plain CloudFormation resource, and the validation records go into the hosted
 * zone without a custom resource holding ACM rights on every certificate.
 */
export class CertificateStack extends Stack {
  readonly certificate: acm.Certificate;

  constructor(scope: Construct, id: string, props: CertificateStackProps) {
    super(scope, id, props);
    const { domainName, hostedZoneId } = props.customDomain;

    // By ID, not a lookup: synth needs no AWS access and the zone is the one the owner named.
    const zone = route53.HostedZone.fromHostedZoneAttributes(this, 'Zone', { hostedZoneId, zoneName: domainName });

    this.certificate = new acm.Certificate(this, 'Certificate', {
      domainName,
      subjectAlternativeNames: [`www.${domainName}`],
      validation: acm.CertificateValidation.fromDns(zone),
    });
  }
}
