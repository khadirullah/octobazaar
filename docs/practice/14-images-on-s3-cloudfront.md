# Task 14: product images on S3 and CloudFront

The catalog service serves the product pictures itself, from `/api/catalog/images/`. Move them to AWS with no code change.

In part 1 you serve them straight from a public S3 bucket. In part 2 you put CloudFront, AWS's content delivery network, in front, and make the bucket private.

## What you'll learn

- S3 buckets, and what "public" really means for one.
- CloudFront, caching, and why a copy near the customer is faster.
- Changing where an app loads files from with one setting.

## Before you start

- The shop running anywhere, as long as browsers can reach it.
- [Product images](../../services/catalog/README.md#product-images) in the catalog README.
- AWS docs on [blocking public access to S3](https://docs.aws.amazon.com/AmazonS3/latest/userguide/access-control-block-public-access.html), [restricting S3 to CloudFront](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/private-content-restricting-access-to-s3.html) and [cache hits](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/cache-hit-ratio.html).

## How to measure

**What these numbers mean.** Pictures are most of what a shop page downloads. Served by the app, every picture costs the app's own CPU and network, and a customer far from the server waits longer for each one. Shops put pictures on a content delivery network, which keeps copies in cities near the customers. And a bucket left open to the internet is how many companies end up in the news.

You record these numbers, once after part 1 and once after part 2.

### 1. Time to fetch one picture

Take the address of one product picture from the shop, then time ten fetches of it and look at the spread:

```bash
for i in $(seq 1 10); do
  curl -s -o /dev/null -w '%{time_total}\n' <picture address>
done | sort -n
```

`time_total` is the seconds from the start of the request to the last byte. `sort -n` puts the ten times in order, so the middle of the list is your typical time. Measure the catalog address first, then the S3 address in part 1, then the CloudFront address in part 2.

To feel the distance, create the bucket in a region far from you.

### 2. Cache hits

CloudFront says in a response header whether it had a copy:

```bash
curl -sI <cloudfront picture address> | grep -i x-cache
```

`Hit from cloudfront` means it served its own copy. `Miss from cloudfront` means it fetched the file from S3 first. Fetch the same picture twice and compare.

### 3. Can anyone read the bucket directly?

```bash
curl -s -o /dev/null -w '%{http_code}\n' \
  https://<bucket name>.s3.<region>.amazonaws.com/images/MOB-1001.svg
```

`200` means anyone on the internet can read the bucket. `403` means the bucket refuses.

### Your results table

| Number | catalog | Part 1, S3 | Part 2, CloudFront |
|---|---|---|---|
| Typical time to fetch one picture | | | |
| Bucket readable directly | not a bucket | | |

## Part 1, make it work

1. Create a bucket and upload the `services/catalog/images/` folder to it.
2. Make the pictures readable by anyone with a bucket policy. This needs the bucket's "block public access" setting turned off.
3. Set `IMAGE_BASE_URL` on the catalog service to the bucket address, with a slash at the end.

> [!WARNING]
> A public bucket is acceptable here only because these pictures are meant to be public anyway. Turning off "block public access" is how private files leak when the wrong bucket gets the same treatment. Part 2 turns it back on.

<details>
<summary>Hint 1, the one setting</summary>

The catalog builds each image link as `IMAGE_BASE_URL` plus the file name, every time it answers. Changing the setting moves every product at once, including products an admin adds later.
</details>

<details>
<summary>Hint 2, the content type</summary>

The folder holds 27 SVG files, one per sample product and one default per category. Browsers show an SVG only when it arrives with the content type `image/svg+xml`, so check the type on the uploaded files.
</details>

<details>
<summary>Hint 3, why the invoice PDFs stay where they are</summary>

The invoices service also keeps files, in `INVOICE_DIR`. Those are private. Each one holds a customer's name, address and order, and only that customer or an admin may download it. A public bucket or a plain CloudFront link would break that.

Moving them to S3 would also need a code change, which this task rules out. If you want to think it through anyway, look up S3 presigned URLs, and compare that with how invoices checks the owner and the checksum on each download today. A bucket would also let several invoices pods share the files, which one `ReadWriteOnce` volume from task 5 cannot.
</details>

### Done when, part 1

- `curl <shop address>/api/catalog/products` shows image links that start with the bucket address.
- The shop shows every picture.
- The part 1 column of your results table is filled in.

## Part 2, make it better

1. **A CloudFront distribution** with the bucket as its origin.
2. **Origin access control**, so only CloudFront can read the bucket.
3. **"Block public access" on again**, and the public bucket policy removed.
4. **`IMAGE_BASE_URL`** set to the CloudFront address, for example `https://d1234abcd.cloudfront.net/images/`.

### Done when, part 2

- The browser's network tab shows every product picture coming from CloudFront.
- A second fetch of the same picture shows `Hit from cloudfront`.
- The direct bucket address answers `403`.
- Turning `IMAGE_BASE_URL` back to its default brings the old links back.
