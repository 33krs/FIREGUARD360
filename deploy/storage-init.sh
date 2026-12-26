#!/bin/sh
# The bucket of the photos, and the API's own key, which reaches only that.
# Safe to run again.
set -eu
mcli alias set local http://storage:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" >/dev/null
mcli mb --ignore-existing local/fireguard-photos
cat > /tmp/photos.json <<'JSON'
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
      "Resource": ["arn:aws:s3:::fireguard-photos/*"]
    }
  ]
}
JSON
mcli admin user add local "$S3_ACCESS_KEY_ID" "$S3_SECRET_ACCESS_KEY"
mcli admin policy create local photos /tmp/photos.json
if ! mcli admin policy attach local photos --user "$S3_ACCESS_KEY_ID" >/tmp/attach.log 2>&1; then
  grep -qi 'already' /tmp/attach.log || { cat /tmp/attach.log >&2; exit 1; }
fi
