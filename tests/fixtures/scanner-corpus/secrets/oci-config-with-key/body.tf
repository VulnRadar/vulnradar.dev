provider "oci" {
  tenancy_ocid = "ocid1.tenancy.oc1..aaaaaaaa2sbxtigxrc4xwegabvw2e2iwcchhnzfl5gaehfmrmt55j7upfmur"
  user_ocid    = "ocid1.user.oc1..aaaaaaaainbavnueopobexfami7ffz3objyp6n6cgslbytexpxvsplwb4ive"
  fingerprint  = "20:3b:97:13:55:1c:5b:0d:d3:37:d8:50:4e:c5:3a:34"
  private_key  = <<EOT
-----BEGIN PRIVATE KEY-----
{{fake1}}
-----END PRIVATE KEY-----
EOT
}
