# Add visual diff screenshot to Publishing guide

- **id:** `2026-12-14-visual-diff-screenshot`
- **version:** 1
- **author:** agent

## Summary

Guides/publishing: Attach the cms-visual-diff screenshot to the Work in drafts before publishing section.

## Edit `Guides/publishing`

Attach cms-visual-diff screenshot and caption to the drafts-and-publishing section.

### Set `content.sections`

```diff yaml
 - id: "drafts-and-publishing"
   title: "Work in drafts before publishing"
   body:
     blocks:
       - type: "paragraph"
         data:
           text: "Edits never go straight to the live site. Changes stay in a draft until you review them in preview and choose to publish. Before publishing, you can open a full diff comparing the draft against what's live — both field by field and visually, side by side or with a before-and-after swipe slider across desktop, tablet, and mobile — then add a short note or have Root AI summarize the changes for you."
       - type: "paragraph"
         data:
           text: "Only Editors and Admins can publish, so Contributors can prepare drafts for someone else to review and approve."
     time: 1790652823393
     version: "2.28.2"
   _arrayKey: "pZ1t9R"
+  image:
+    src: "https://lh3.googleusercontent.com/FhabPaHjfl_lvpBlswg91C2OlvrKJfWrENu6qtWYa51IjphPONROLZhAFeRl2h6bd29X8Yvq-s7Ib2YF7lwJaz3OyZffsrJZEgQ"
+    width: 1920
+    height: 1200
+    alt: "The visual diff viewer in the Root.js CMS comparing the published and draft versions of a page side by side, highlighting a changed headline, edited body copy, and a newly added seasonal banner while keeping unchanged sections below aligned."
+    gcsPath: "/rootjs-dev.appspot.com/www/uploads/8785c8725142c5b9485aa176ebb673619fccea8a.png"
+    assetId: "LLcZBfEcYMTk"
+    filename: "cms-visual-diff.png"
+  caption: "Visual diff comparing the published page with a draft side by side, highlighting copy edits and a new banner while keeping unchanged sections aligned."
 - id: "scheduling"
   title: "Scheduled publishing"
   body:
     blocks:
       - type: "paragraph"
         data:
           text: "Pick a date and time, and the page publishes automatically. Nobody has to be online at midnight to push a button, and the scheduled time shows up in the doc's status so the whole team can see it."
     time: 1790652823393
     version: "2.28.2"
   _arrayKey: "kTKhf2"
 - id: "releases"
   title: "Bundle changes into releases"
   body:
     blocks:
       - type: "paragraph"
         data:
           text: "A release groups multiple docs, along with connected data like a pricing spreadsheet, so they all go live together. Teams can assemble a release over days or weeks, review field and visual diffs across every page in the release, and publish everything in one click or schedule it for launch time. Nothing goes out early, and nothing gets forgotten."
     time: 1790652823393
     version: "2.28.2"
   caption: "Upcoming and past releases, each bundling docs and data sources with an owner and scheduled publish time."
   image:
     filename: "cms-releases.png"
     uploadedBy: "stevenle08@gmail.com"
     uploadedAt: "1795491595558"
     width: 1920
     height: 1200
     src: "https://lh3.googleusercontent.com/aKeAAQwlrnX0Q44aSjAA8PkMFAt-aGahIIORbxFBIu5XG4VflZt7NIX0hZwX6AnspmIAy41mKugFh-mq565qH9g_xwo09E8M-mhU"
     gcsPath: "/rootjs-dev.appspot.com/www/uploads/05fa3a7a9c63d9fd43e93093e901048ea70be0a6.png"
     alt: "The Releases page in the Root.js CMS, listing scheduled, unpublished and published releases that bundle docs and data sources, with who last acted on each and when."
     assetId: "vhBjYc649YcH"
   _arrayKey: "qizD3W"
 - id: "checks"
   title: "Automated publishing checks"
   body:
     blocks:
       - type: "paragraph"
         data:
           text: "Publishing checks run automatically whenever someone goes to publish. A built-in check flags missing translations, and developers can add custom checks for things like broken links, missing alt text, required legal copy, or SEO fields. Each check can either warn the editor or block publishing until it's resolved."
     time: 1790652823393
     version: "2.28.2"
   _arrayKey: "9YcVYp"
 - id: "history"
   title: "Full version history"
   body:
     blocks:
       - type: "paragraph"
         data:
           text: "The CMS saves a snapshot every time a doc is saved, plus a tagged version whenever it's published. You can compare any two versions side by side — inspecting both the changed fields and a visual diff of the rendered page — restore an older version, or copy it into a new doc. Individual fields keep their own history too, so you can roll back a single paragraph without undoing the rest of the page."
     time: 1790652823393
     version: "2.28.2"
   caption: "Version history showing every save and publish, who made it, and options to compare, restore, or copy."
   image:
     filename: "cms-version-history.png"
     uploadedBy: "stevenle08@gmail.com"
     uploadedAt: "1795491607618"
     width: 1920
     height: 1200
     src: "https://lh3.googleusercontent.com/LYJuuHd5pcp2n5M85MMcL_FNM2gxSyqd3vsh7Q3oDtnnlfvQ_YH7DKzrFoYLG4KEghVZuMIzJu6nvrw7T0or7wfcLhDNsscpQ7Q"
     gcsPath: "/rootjs-dev.appspot.com/www/uploads/f976885a37f62618843d73ab1f211bf13eebe912.png"
     alt: "The version history of a page in the Root.js CMS, listing autosaved and published versions with who made each one, a publish message, and actions to compare, restore, or copy a version."
     assetId: "ftvaLtDdC8Yz"
   _arrayKey: "GLxLUz"
```
