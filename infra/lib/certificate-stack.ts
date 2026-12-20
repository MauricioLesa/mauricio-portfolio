import { Stack, StackProps, aws_certificatemanager as acm, aws_route53 as route53 } from 'aws-cdk-lib';
import { Construct } from 'constructs';
import type { CustomDomain } from './custom-domain';

/** CloudFront only uses ACM certificates from this region. */
export const CERTIFICATE_REGION = 'us-east-1';

export interface CertificateStackProps extends StackProps {
  readonly customDomain: CustomDomain;
}

/** The DNS-validated ACM certificate for the apex and `www.` (T033), read by PortfolioStack across regions. */
export class CertificateStack extends Stack {
  readonly certificate: acm.Certificate;

  /** Creates the certificate, validated by records CloudFormation adds to the given hosted zone. */
  constructor(scope: Construct, id: string, props: CertificateStackProps) {
    super(scope, id, props);
    const { domainName, hostedZoneId } = props.customDomain;

    // By ID, not a lookup, so synth needs no AWS access.
    const hostedZone = route53.HostedZone.fromHostedZoneAttributes(this, 'Zone', { hostedZoneId, zoneName: domainName });

    this.certificate = new acm.Certificate(this, 'Certificate', {
      domainName,
      subjectAlternativeNames: [`www.${domainName}`],
      validation: acm.CertificateValidation.fromDns(hostedZone),
    });
  }
}
