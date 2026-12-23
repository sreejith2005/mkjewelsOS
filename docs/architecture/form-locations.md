# Forms location questions

Choose **Location** from **Add question** or **Field type**, then set **Location type**. Add a **Country** question before **State or province**, then **City** and optionally **District**. Link each child to its parent. Use **Text** for street addresses. **Indian PIN code** checks the six-digit format. It is a separate setting from the existing PIN lookup.

The form saves the exact displayed label. For places shared with the customer reference catalogue, the migration uses the existing canonical label and makes its aliases searchable. For example, Bangalore and Bengaluru find the same choice. Changing a parent clears its descendants. Forms without this setting and historical responses keep their existing values.

The supplementary catalogue is a snapshot of [GeoNames](https://www.geonames.org/export/) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) obtained on 17 December 2026. We extracted names and administrative parents from countryInfo.txt, admin1CodesASCII.txt, admin2Codes.txt, and cities500.zip, then matched existing JewelOS labels and aliases. Countries and first-level divisions follow the source. The cities list covers GeoNames' cities500 extract, plus JewelOS's own scoped reference cities. It is not an exhaustive list of every locality or village. Entirely unlisted places cannot be entered as free text on a location question. Existing customer reference rows, permissions and historic customer data are separate from the added catalogue.

For an FMS workflow that uses just one section of an existing form, keep the linked location questions together in that section. Separate form versions can retain the existing text questions while a new version uses the dropdowns.

Source SHA-256:

- countryInfo.txt: 79f8f59ea01cbb40438bf1856dd6c2ff201f03f8fc72d0530b2646aaf603ef04
- admin1CodesASCII.txt: ba73af817b69f27cf741a8e5254bb602c5ddcf34e3c085cd71177d6e99d5acb9
- admin2Codes.txt: 2ba983fe7b9896e3afbc0a7178d3e9a323bb59b6bcde8d85487ce26026a9dc6d
- cities500.zip: 85e6501c28b2cf3d803319276947cd96c644178796955b93225495fb4f8fd4af
