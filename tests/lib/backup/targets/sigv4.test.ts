import { describe, expect, it } from "vitest";
import {
  EMPTY_SHA256,
  canonicalQuery,
  signV4,
  uriEncode,
} from "@/lib/backup/targets/sigv4";

/**
 * AWS's published examples. The S3 ones are from the Amazon S3 API reference,
 * "Signature Calculations for the Authorization Header: Transferring Payload
 * in a Single Chunk", and get-vanilla is from the SigV4 test suite. A signer
 * that matches all of them byte for byte has the canonical request, the
 * string to sign and the key derivation right.
 */

const S3_DOC_CREDS = {
  accessKeyId: "AKIAIOSFODNN7EXAMPLE",
  secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
};
const S3_DOC_SCOPE = {
  region: "us-east-1",
  service: "s3",
  date: new Date("2013-05-24T00:00:00Z"),
};

function signatureOf(authorization: string): string {
  return authorization.split("Signature=")[1];
}

describe("signV4 against AWS's published examples", () => {
  it("GET Object with a Range header", () => {
    const { headers, url } = signV4(
      {
        method: "GET",
        origin: "https://examplebucket.s3.amazonaws.com",
        path: "/test.txt",
        headers: {
          Range: "bytes=0-9",
          "x-amz-content-sha256": EMPTY_SHA256,
        },
        payloadHash: EMPTY_SHA256,
      },
      S3_DOC_CREDS,
      S3_DOC_SCOPE,
    );
    expect(url).toBe("https://examplebucket.s3.amazonaws.com/test.txt");
    expect(headers.authorization).toBe(
      "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, " +
        "SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, " +
        "Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41",
    );
  });

  it("PUT Object, with a key that needs encoding", () => {
    const payloadHash =
      "44ce7dd67c959e0d3524ffac1771dfbba87d2b6b4b4e99e42034a8b803f8b072";
    const { headers, url } = signV4(
      {
        method: "PUT",
        origin: "https://examplebucket.s3.amazonaws.com",
        path: "/test$file.text",
        headers: {
          Date: "Fri, 24 May 2013 00:00:00 GMT",
          "x-amz-storage-class": "REDUCED_REDUNDANCY",
          "x-amz-content-sha256": payloadHash,
        },
        payloadHash,
      },
      S3_DOC_CREDS,
      S3_DOC_SCOPE,
    );
    expect(url).toBe("https://examplebucket.s3.amazonaws.com/test%24file.text");
    expect(signatureOf(headers.authorization)).toBe(
      "98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd",
    );
  });

  it("GET Bucket lifecycle, a subresource with no value", () => {
    const { headers, url } = signV4(
      {
        method: "GET",
        origin: "https://examplebucket.s3.amazonaws.com",
        path: "/",
        query: [["lifecycle", ""]],
        headers: { "x-amz-content-sha256": EMPTY_SHA256 },
        payloadHash: EMPTY_SHA256,
      },
      S3_DOC_CREDS,
      S3_DOC_SCOPE,
    );
    expect(url).toBe("https://examplebucket.s3.amazonaws.com/?lifecycle=");
    expect(signatureOf(headers.authorization)).toBe(
      "fea454ca298b7da1c68078a5d1bdbfbbe0d65c699e0f91ac7a200a0136783543",
    );
  });

  it("GET Bucket (list objects), with the query sorted", () => {
    const { headers } = signV4(
      {
        method: "GET",
        origin: "https://examplebucket.s3.amazonaws.com",
        path: "/",
        query: [
          ["prefix", "J"],
          ["max-keys", "2"],
        ],
        headers: { "x-amz-content-sha256": EMPTY_SHA256 },
        payloadHash: EMPTY_SHA256,
      },
      S3_DOC_CREDS,
      S3_DOC_SCOPE,
    );
    expect(signatureOf(headers.authorization)).toBe(
      "34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7",
    );
  });

  it("get-vanilla from the SigV4 test suite", () => {
    const { headers } = signV4(
      {
        method: "GET",
        origin: "https://example.amazonaws.com",
        path: "/",
        payloadHash: EMPTY_SHA256,
      },
      {
        accessKeyId: "AKIDEXAMPLE",
        secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
      },
      {
        region: "us-east-1",
        service: "service",
        date: new Date("2015-08-30T12:36:00Z"),
      },
    );
    expect(headers.authorization).toBe(
      "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, " +
        "SignedHeaders=host;x-amz-date, " +
        "Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31",
    );
  });
});

describe("encoding", () => {
  it("encodes everything outside the unreserved set, slashes only when asked", () => {
    expect(uriEncode("a b/c$d'e~f")).toBe("a%20b%2Fc%24d%27e~f");
    expect(uriEncode("a b/c", false)).toBe("a%20b/c");
  });

  it("sorts the query by encoded name, then value", () => {
    expect(
      canonicalQuery([
        ["prefix", "backups/"],
        ["list-type", "2"],
        ["continuation-token", "a+b="],
      ]),
    ).toBe("continuation-token=a%2Bb%3D&list-type=2&prefix=backups%2F");
  });
});
