// Run inside the API's container, with its key and addresses: `put` stores a
// file; either way it prints the address a browser would open.
const console = require("node:console");
const {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} = require("@aws-sdk/client-s3");
const { getSignedUrl } = require("@aws-sdk/s3-request-presigner");

const env = process.env;
const client = (endpoint) =>
  new S3Client({
    endpoint,
    region: "us-east-1",
    forcePathStyle: true,
    credentials: {
      accessKeyId: env.S3_ACCESS_KEY_ID,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY,
    },
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
const file = { Bucket: env.S3_BUCKET, Key: "drill.txt" };

(async () => {
  if (process.argv.includes("put"))
    await client(env.S3_ENDPOINT).send(
      new PutObjectCommand({ ...file, Body: "the drill's photo" }),
    );
  console.log(
    await getSignedUrl(
      client(env.S3_PUBLIC_ENDPOINT),
      new GetObjectCommand(file),
      { expiresIn: 300 },
    ),
  );
})();
