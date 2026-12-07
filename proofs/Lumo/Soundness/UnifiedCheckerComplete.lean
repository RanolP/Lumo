import Lumo.Soundness.UnifiedChecker

set_option linter.unusedSimpArgs false
set_option linter.unusedSectionVars false

/-! Completeness of the annotated checker: every frame-free `CompTy` derivation can be
annotated so that `okC` accepts it at a head type that widens to the derived type. The
statement holds for every larger effect set, because `effects` weakens and the checker's
fresh boundaries depend on the effect set. -/
namespace Lumo.Soundness.Unified

open Effects (CapRef EffectSet Included)

theorem ValsTy.regular' : ∀ {vs : List Val} {ts : List VTy} {m : Scope}, ValsTy sig s A Γ Δ vs ts m →
    VWFs m [] ts
  | [], _, _, h => by cases h; exact .nil
  | _ :: _, _, _, h => by
    cases h with
    | cons hv hvs hm => exact .cons hv.regular (VWFs.caps (fun _ hc => hm.subset hc) (ValsTy.regular' hvs))

theorem wideV_of (hs : SubV q t) (hm : mq <:+ m) (hms : m <:+ s) (hw : VWF m [] t) :
    wideV s q mq t m = true := by
  simp [wideV, subV_iff_SubV, vwf_iff, hs, hm, hms, hw]

theorem checkVs_of : ∀ (as : List AVal) (ts : List VTy), okVs sig s A Γ Δ m as = true →
    SubVs (AVals.ty as) ts → VWFs m' [] ts → m <:+ m' → m' <:+ s → checkVs sig s A Γ Δ as ts m' = true
  | [], [], _, _, _, _, _ => by simp [checkVs]
  | a :: as, t :: ts, h, hs, hw, hm, hm' => by
    simp only [okVs, Bool.and_eq_true, decide_eq_true_eq] at h
    simp only [AVals.ty] at hs
    cases hs with
    | cons hs1 hs2 =>
      cases hw with
      | cons hw1 hw2 =>
        simp only [checkVs, Bool.and_eq_true]
        exact ⟨⟨h.1.1, wideV_of hs1 (h.1.2.trans hm) hm' hw1⟩, checkVs_of as ts h.2 hs2 hw2 hm hm'⟩
  | [], _ :: _, _, hs, _, _, _ => by simp only [AVals.ty] at hs; cases hs
  | _ :: _, [], _, hs, _, _, _ => by simp only [AVals.ty] at hs; cases hs

theorem nilOr_of {α : Type} {xs : List α} (h : xs = [] → m = []) : nilOr xs m = m := by
  cases xs
  · exact (h rfl).symm
  · rfl

section
variable {sig : Signature} (hsig : sig.WellFormed)
include hsig

theorem op_result_closed (ho : OperationAt sig cap op o) : VWF [] [] o.result := by
  obtain ⟨d, hd, _, ho, _⟩ := ho
  exact ((hsig.2.2 d hd).2.1 o ho).2

/-- Annotating a handler's clauses, one fresh boundary per clause; each result is widened to
the handler's scope. -/
theorem clauses_complete {cs : List Clause} {caps : List String} {L : List Nat} {loc : String → String → Scope}
    {s : Scope} {A : AbortEnv} {Γ : ValueContext} {Δ : ComputationContext} {es es' : EffectSet} {r : VTy}
    (h2 : ∀ cap op ts b, Clause.mk cap op ts b ∈ cs → cap ∈ caps ∧ ∃ o, OperationAt sig cap op o ∧ ts = o.params)
    (hloc : ∀ cap op, loc cap op <:+ s)
    (ih : ∀ cap op (o : Operation) b, cap ∈ caps → OperationAt sig cap op o → Clause.mk cap op o.params b ∈ cs →
      ∀ l, l ∉ L → l ∉ Scope.labels s → FrameFree (b.labelAbort l) → ∀ es', Included es es' →
        ∃ a : AComp, a.erase = b.labelAbort l ∧
          okC sig (.abort l :: s) ((l, (r, s)) :: A) (o.params.map (·, .abort l :: s) ++ Γ) Δ es' a = true ∧
          Widen (.abort l :: s) a.ty a.loc (.ret o.result) (loc cap op))
    (hes : Included es es') :
    ∀ cs' : List Clause, (∀ cl ∈ cs', cl ∈ cs) → Clauses.FrameFree cs' →
      ∃ as : List AClause, AClauses.erase as = cs' ∧ okClauses sig s A Γ Δ es' r as = true
  | [], _, _ => ⟨[], rfl, by simp [okClauses]⟩
  | .mk cap op ts b :: cs', hsub, ff => by
    obtain ⟨as, he, hok⟩ := clauses_complete h2 hloc ih hes cs' (fun cl h => hsub cl (.tail _ h)) ff.2
    have hmem := hsub _ List.mem_cons_self
    obtain ⟨hcap, o, ho, rfl⟩ := h2 cap op ts b hmem
    obtain ⟨l, hl⟩ := fresh_exists (L ++ checkLabels s A Γ Δ es' ++ r.labels ++ b.labels)
    simp only [List.mem_append, not_or] at hl
    have hls : l ∉ Scope.labels s := fun h => hl.1.1.2 (by simp [checkLabels, h])
    obtain ⟨a, hea, hoka, hwa⟩ := ih cap op o b hcap ho hmem l hl.1.1.1 hls
      ((Comp.frameFree_labelAbort b l).mpr ff.1) es' hes
    have hwa' := hwa.up (hloc cap op) (List.suffix_cons _ _)
      (.ret (VWF.suffix List.nil_suffix (op_result_closed hsig ho)))
    have hun : a.erase.unlabel l = b := by rw [hea]; exact Comp.unlabel_labelAbort b l hl.2
    refine ⟨.mk cap op o.params l a :: as, by simp [AClauses.erase, hun, he], ?_⟩
    simp only [okClauses, Bool.and_eq_true, hok, and_true, Bool.not_eq_true', memb_eq_false, hun,
      List.all_eq_true, Bool.or_eq_true, decide_eq_false_iff_not, Bool.and_eq_false_iff,
      List.mem_append, not_or]
    refine ⟨⟨⟨hl.1.1.2, hl.1.2⟩, hl.2⟩, fun d hd => ?_⟩
    by_cases hn : d.name = cap
    · refine .inr fun o' ho' => ?_
      by_cases hm : o'.name = op ∧ o'.params = o.params
      · have := operation_unique hsig ⟨d, hd, hn, ho', hm.1⟩ ho
        subst this
        exact .inr ⟨hoka, wideC_iff.mpr hwa'⟩
      · refine .inl ?_
        by_cases h1 : o'.name = op
        · exact .inr (fun h2 => hm ⟨h1, h2⟩)
        · exact .inl h1
    · exact .inl hn

/-- Completeness: a typed frame-free computation has an accepted annotation whose head type
and locality widen to the derived ones, under every larger effect set. -/
theorem okC_complete_all (hst : SigFormed sig) (h : CompTy sig s A Γ Δ es c r m) : FrameFree c → ∀ es', Included es es' →
    ∃ a : AComp, a.erase = c ∧ okC sig s A Γ Δ es' a = true ∧ Widen s a.ty a.loc r m := by
  refine CompTy.rec
    (motive_1 := fun s A Γ Δ v t m _ => v.FrameFree →
      ∃ a : AVal, a.erase = v ∧ okV sig s A Γ Δ a = true ∧ SubV a.ty t ∧ a.loc <:+ m)
    (motive_2 := fun s A Γ Δ es c r m _ => FrameFree c → ∀ es', Included es es' →
      ∃ a : AComp, a.erase = c ∧ okC sig s A Γ Δ es' a = true ∧ Widen s a.ty a.loc r m)
    (motive_3 := fun s A Γ Δ vs ts m _ => Vals.FrameFree vs →
      ∃ as : List AVal, AVals.erase as = vs ∧ SubVs (AVals.ty as) ts ∧
        ∀ m', m <:+ m' → okVs sig s A Γ Δ m' as = true)
    (motive_4 := fun s A Γ Δ cs rs m _ => Comps.FrameFree cs →
      ∃ as : List AComp, AComps.erase as = cs ∧ ∀ m', m <:+ m' → m' <:+ s → checkCs sig s A Γ Δ as rs m' = true)
    (motive_5 := fun s A Γ Δ es fs ts m _ => Fields.FrameFree fs → ∀ es', Included es es' →
      ∃ as : List AField, AFields.erase as = fs ∧ AFields.types as = ts ∧
        ∀ m', m <:+ m' → m' <:+ s → okFields sig s A Γ Δ es' m' as = true)
    (motive_6 := fun s A Γ Δ es t mv bs r m _ => Cases.FrameFree bs → ∀ es', Included es es' →
      ∃ as : List ACase, ACases.erase as = bs ∧
        ∀ m', m <:+ m' → m' <:+ s → okCases sig s A Γ Δ es' t mv r m' as = true)
    (motive_7 := fun s A Γ Δ es r cs _ _ => Clauses.FrameFree cs → ∀ es', Included es es' →
      ∃ as : List AClause, AClauses.erase as = cs ∧ okClauses sig s A Γ Δ es' r as = true)
    (motive_8 := fun top s A Γ Δ es l r m k _ => top = [] → VWF m [] r → m <:+ s → Block.FrameFree k → ∀ es', Included es es' →
      ∃ ak : ABlock, ABlock.erase ak = k ∧ okBlock sig s A Γ Δ es' l r m ak = true)
    (motive_9 := fun _ _ _ _ _ _ _ _ _ _ _ => True)
    ?vvar ?vtag ?vcap ?vtuple ?vthunk ?vroll ?vunroll ?vsub ?vplain
    ?cvar ?cret ?clet ?cforce ?cfn ?capp ?cglobal ?cbundle ?cbapp ?cmatch ?cdup ?cdrop ?chandler
    ?cwith ?cabort ?cperform ?cframe ?csub ?ceff ?cplain ?cpbot ?cgbot ?cbot
    ?vsnil ?vscons ?csnil ?cscons ?fnil ?fcons ?knil ?kcons ?clmk ?bbody ?bbind ?frm h
  case vvar =>
    intro Γ i t m s A Δ hi hm hw _
    exact ⟨.var i t m, rfl, by simp [okV, hi, hm, vwf_iff, hw], .refl, List.suffix_refl _⟩
  case vplain =>
    intro Γ i t m s A Δ hi hp hw _
    exact ⟨.var i t [], rfl, by simp [okV, hi, hp, vwf_iff, hw], .refl, List.suffix_refl _⟩
  case vtag => intros; exact ⟨.tag _, rfl, by simp [okV], .refl, List.nil_suffix⟩
  case vcap =>
    intro m l a c s A Γ Δ hm hms _
    exact ⟨.cap l a c m, rfl, by simp [okV, memb_iff, hm, hms], .refl, List.suffix_refl _⟩
  case vtuple =>
    intro s A Γ Δ vs ts m hvs ih ff
    obtain ⟨as, he, hs, hok⟩ := ih ff
    have hn : nilOr as m = m := nilOr_of fun h => by
      subst h; simp only [AVals.erase] at he; subst he; cases hvs; rfl
    refine ⟨.tuple m as, by simp [AVal.erase, he], ?_, by simpa [AVal.ty] using SubV.tuple hs, List.suffix_refl _⟩
    simp only [okV, Bool.and_eq_true, decide_eq_true_eq]
    exact ⟨⟨hn, hvs.locality⟩, hok m (List.suffix_refl _)⟩
  case vthunk =>
    intro m s r A Γ Δ c m' hm hw hc ih ff
    obtain ⟨a, he, hok, hwa⟩ := ih ff _ (fun _ h => h)
    refine ⟨.thunk m r a, by simp [AVal.erase, he], ?_, .refl, List.suffix_refl _⟩
    have hwa' := hwa.up hc.locality (List.suffix_refl _) hw
    simp only [okV, Bool.and_eq_true, decide_eq_true_eq, cwf_iff, wideC_iff]
    rw [← restrict_eq]
    exact ⟨⟨⟨hm, hw⟩, hok⟩, hwa'⟩
  case vroll =>
    intro m x t s A Γ Δ v hw hv ih ff
    obtain ⟨a, he, hok, hs, hl⟩ := ih ff
    refine ⟨.roll x t m a, by simp [AVal.erase, he], ?_, .refl, List.suffix_refl _⟩
    simp only [okV, Bool.and_eq_true, vwf_iff]
    exact ⟨⟨hw, hok⟩, wideV_of hs hl hv.locality hv.regular⟩
  case vunroll =>
    intro s A Γ Δ v x t m hv hw hw' ih ff
    obtain ⟨a, he, hok, hs, hl⟩ := ih ff
    refine ⟨.unroll x t m a, by simp [AVal.erase, he], ?_, .refl, List.suffix_refl _⟩
    simp only [okV, Bool.and_eq_true, vwf_iff]
    exact ⟨⟨hok, wideV_of hs hl hv.locality hw⟩, hw'⟩
  case vsub =>
    intro s A Γ Δ v t m u m' _ hs _ hmm _ ih ff
    obtain ⟨a, he, hok, hs', hl⟩ := ih ff
    exact ⟨a, he, hok, .trans hs' hs, hl.trans hmm⟩
  case cvar =>
    intro Δ i sc r s es A Γ hl hi he hw _ es' hes
    refine ⟨.var i r sc, rfl, ?_, .inl ⟨rfl, .inl rfl⟩⟩
    simp only [okC, Bool.and_eq_true, decide_eq_true_eq, effInclb_iff, cwf_iff]
    exact ⟨⟨⟨hl, hi⟩, fun x h => hes x (he x h)⟩, hw⟩
  case cret =>
    intro s A Γ Δ v t m es hv ih ff es' _
    obtain ⟨a, he, hok, hs, hl⟩ := ih ff
    exact ⟨.ret a, by simp [AComp.erase, he], by simpa [okC] using hok,
      .inr ⟨.ret hs, .ret hv.regular, .inl hl, hv.locality⟩⟩
  case clet =>
    intro s A Γ Δ es c t m₁ b r m _ _ ihc ihb ff es' hes
    obtain ⟨ac, hec, hokc, hwc⟩ := ihc ff.1 es' hes
    obtain ⟨ab, heb, hokb, hwb⟩ := ihb ff.2 es' hes
    refine ⟨.letE t m₁ ac ab, by simp [AComp.erase, hec, heb], ?_, hwb⟩
    simp only [okC, Bool.and_eq_true, wideC_iff]
    exact ⟨⟨hokc, hwc⟩, hokb⟩
  case cforce =>
    intro s A Γ Δ v r m es hv ih ff es' _
    obtain ⟨a, he, hok, hs, hl⟩ := ih ff
    refine ⟨.force r m a, by simp [AComp.erase, he], ?_, .inl ⟨rfl, .inl rfl⟩⟩
    simp only [okC, Bool.and_eq_true]
    exact ⟨hok, wideV_of hs hl hv.locality hv.regular⟩
  case cfn =>
    intro m s fs vs cs r A Γ Δ b m' es hm hw hb hm' ih ff es' _
    obtain ⟨a, he, hok, hwa⟩ := ih ff fs (fun _ h => h)
    refine ⟨.fn m fs vs cs r a, by simp [AComp.erase, he], ?_, .inl ⟨rfl, .inl rfl⟩⟩
    have hwa' := hwa.up hm' (List.suffix_cons _ _) (CWF.suffix hm' (CompTy.regular hsig hb))
    simp only [okC, Bool.and_eq_true, decide_eq_true_eq, cwf_iff, wideC_iff]
    rw [← restrict_eq]
    exact ⟨⟨⟨hm, hw⟩, hok⟩, hwa'⟩
  case capp =>
    intro s A Γ Δ es f fs ts rs r m vs mv cs mc _ hfs hvs hcs ihf ihvs ihcs ff es' hes
    obtain ⟨af, hef, hokf, hwf⟩ := ihf ff.1 es' hes
    obtain ⟨avs, hevs, hsvs, hokvs⟩ := ihvs ff.2.1
    obtain ⟨acs, hecs, hokcs⟩ := ihcs ff.2.2
    refine ⟨.app fs ts rs r m af avs acs, by simp [AComp.erase, hef, hevs, hecs], ?_, .inl ⟨rfl, .inl rfl⟩⟩
    have hmv := hvs.locality
    simp only [okC, Bool.and_eq_true, wideC_iff, effInclb_iff]
    exact ⟨⟨⟨⟨hokf, hwf⟩, fun x h => hes x (hfs x h)⟩,
      checkVs_of avs ts (hokvs mv (List.suffix_refl _)) hsvs
        (VWFs.caps (fun _ hc => hmv.subset hc) (ValsTy.regular' hvs)) hmv (List.suffix_refl _)⟩,
      hokcs s hcs.locality (List.suffix_refl _)⟩
  case cglobal =>
    intro f refs s A Γ Δ caps m es hf hrefs hcaps hinc hw ih ff es' _
    obtain ⟨acs, he, hs, hok⟩ := ih ff
    have hn : nilOr acs m = m := nilOr_of fun h => by
      subst h; simp only [AVals.erase] at he; subst he
      exact (show ∀ {ts m}, ValsTy sig s A Γ Δ [] ts m → m = [] from fun h => by cases h; rfl) hcaps
    refine ⟨.global f refs m acs, by simp [AComp.erase, he], ?_, .inl ⟨rfl, .inl rfl⟩⟩
    simp only [okC, Bool.and_eq_true, memb_iff, decide_eq_true_eq, inclb_iff, cwf_iff]
    exact ⟨⟨⟨⟨⟨hf, hrefs⟩, hn⟩, checkVs_of acs _ (hok m (List.suffix_refl _)) hs (ValsTy.regular' hcaps)
      (List.suffix_refl _) hcaps.locality⟩, hinc⟩, hw⟩
  case cbundle =>
    intro s A Γ Δ es fs ts m hfs hnd ih ff es' hes
    obtain ⟨as, he, hty, hok⟩ := ih ff es' hes
    have hms : m <:+ s := (CompTy.bundle (es := es) hfs hnd).locality
    have hn : nilOr as m = m := nilOr_of fun h => by
      subst h; simp only [AFields.erase] at he; subst he; cases hfs; rfl
    refine ⟨.bundle m as, by simp [AComp.erase, he], ?_, .inl ⟨by simp [AComp.ty, hty], .inl rfl⟩⟩
    simp only [okC, Bool.and_eq_true, decide_eq_true_eq, he]
    exact ⟨⟨hn, hok m (List.suffix_refl _) hms⟩, hnd⟩
  case cbapp =>
    intro s A Γ Δ es c ts m tag r _ hm ih ff es' hes
    obtain ⟨a, he, hok, hw⟩ := ih ff es' hes
    refine ⟨.bundleApp ts r m a tag, by simp [AComp.erase, he], ?_, .inl ⟨rfl, .inl rfl⟩⟩
    simp only [okC, Bool.and_eq_true, wideC_iff, memb_iff]
    exact ⟨⟨hok, hw⟩, hm⟩
  case cmatch =>
    intro s A Γ Δ v t mv bs es r m hv hex hcs hw ihv ihcs ff es' hes
    obtain ⟨av, hev, hokv, hsv, hlv⟩ := ihv ff.1
    obtain ⟨acs, hecs, hokcs⟩ := ihcs ff.2 es' hes
    have hms : m <:+ s := (CompTy.matchE (es := es) hv hex hcs hw).locality
    have hn : nilOr acs m = m := nilOr_of fun h => by
      subst h; simp only [ACases.erase] at hecs; subst hecs; cases hcs; rfl
    refine ⟨.matchE t mv r m av acs, by simp [AComp.erase, hev, hecs], ?_, .inl ⟨rfl, .inl rfl⟩⟩
    simp only [okC, Bool.and_eq_true, decide_eq_true_eq, cwf_iff, hecs]
    exact ⟨⟨⟨⟨⟨hokv, wideV_of hsv hlv hv.locality hv.regular⟩, (exhaustive_iff _ _).mp hex⟩, hn⟩,
      hokcs m (List.suffix_refl _) hms⟩, hw⟩
  case cdup =>
    intro s A Γ Δ v t mv es b r m hv _ ihv ihb ff es' hes
    obtain ⟨av, hev, hokv, hsv, hlv⟩ := ihv ff.1
    obtain ⟨ab, heb, hokb, hwb⟩ := ihb ff.2 es' hes
    refine ⟨.dup t mv av ab, by simp [AComp.erase, hev, heb], ?_, hwb⟩
    simp only [okC, Bool.and_eq_true]
    exact ⟨⟨hokv, wideV_of hsv hlv hv.locality hv.regular⟩, hokb⟩
  case cdrop =>
    intro s A Γ Δ v t mv es _ ihv ff es' _
    obtain ⟨av, hev, hokv, _⟩ := ihv ff
    exact ⟨.drop av, by simp [AComp.erase, hev], by simpa [okC] using hokv, .inl ⟨rfl, .inl rfl⟩⟩
  case chandler =>
    intro m s r A Γ Δ es cs caps hm hw hnd hcl ihcl ff es' hes
    obtain ⟨acs, he, hok⟩ := ihcl ff es' hes
    refine ⟨.handler r caps m acs, by simp [AComp.erase, he], ?_, .inl ⟨rfl, .inl rfl⟩⟩
    have hshape : clausesShape sig caps cs = true := by
      cases hcl with
      | mk L loc h1 h2 h3 _ _ h5 => exact clausesShape_iff.mpr ⟨⟨h1, h2, h3⟩, h5⟩
    simp only [okC, Bool.and_eq_true, decide_eq_true_eq, vwf_iff, he]
    rw [← restrict_eq]
    exact ⟨⟨⟨⟨hm, hw⟩, hnd⟩, hshape⟩, hok⟩
  case cwith =>
    intro m r k s A Γ Δ es L hw hnd hm _ ihk ff es' hes
    obtain ⟨l, hl⟩ := fresh_exists (L ++ checkLabels s A Γ Δ es' ++ k.labels)
    simp only [List.mem_append, not_or] at hl
    have hls : l ∉ Scope.labels s := fun h => hl.1.2 (by simp [checkLabels, h])
    obtain ⟨ak, he, hok⟩ := ihk l hl.1.1 hls rfl hw hm ff es' hes
    refine ⟨.withE r m l ak, by simp [AComp.erase, he], ?_, .inl ⟨rfl, .inl rfl⟩⟩
    simp only [okC, Bool.and_eq_true, decide_eq_true_eq, vwf_iff, Bool.not_eq_true', memb_eq_false,
      he, List.mem_append, not_or]
    exact ⟨⟨⟨⟨hw, hnd⟩, hm⟩, hl.1.2, hl.2⟩, hok⟩
  case cabort =>
    intro r mb s l A Γ Δ v mv es hl hm hv hmv ihv ff es' _
    obtain ⟨a, he, hok, hs, hla⟩ := ihv ff
    refine ⟨.abortAt l mv a, by simp [AComp.erase, he], ?_, .inl ⟨rfl, .inl rfl⟩⟩
    simp only [okC, hl, Bool.and_eq_true, memb_iff, decide_eq_true_eq]
    exact ⟨⟨⟨hm, hok⟩, wideV_of hs hla hv.locality hv.regular⟩, hmv⟩
  case cperform =>
    intro s A Γ Δ c ref m op o vs mv es hc ho hvs hr ihc ihvs ff es' _
    obtain ⟨ac, hec, hokc, hsc, hlc⟩ := ihc ff.1
    obtain ⟨avs, hevs, hsvs, hokvs⟩ := ihvs ff.2
    have hmv := hvs.locality
    refine ⟨.perform ref o m ac op avs, by simp [AComp.erase, hec, hevs], ?_, .inl ⟨rfl, .inl rfl⟩⟩
    simp only [okC, Bool.and_eq_true, vwf_iff, opAt_iff]
    exact ⟨⟨⟨⟨hokc, wideV_of hsc hlc hc.locality hc.regular⟩, ho⟩,
      checkVs_of avs _ (hokvs mv (List.suffix_refl _)) hsvs
        (VWFs.caps (fun _ h => hmv.subset h) (ValsTy.regular' hvs)) hmv (List.suffix_refl _)⟩, hr⟩
  case cpbot =>
    intro s A Γ Δ c m vs ts mv es op hc hvs ihc ihvs ff es' _
    obtain ⟨ac, hec, hokc, hsc, hlc⟩ := ihc ff.1
    obtain ⟨avs, hevs, _, hokvs⟩ := ihvs ff.2
    refine ⟨.performBot ac op avs, by simp [AComp.erase, hec, hevs], ?_, .inl ⟨rfl, .inl rfl⟩⟩
    simp only [okC, Bool.and_eq_true]
    exact ⟨⟨hokc, wideV_of hsc (hlc.trans hc.locality) (List.suffix_refl _) (VWF.suffix List.nil_suffix .bot_v)⟩,
      hokvs s hvs.locality⟩
  case cgbot =>
    intro f s A Γ Δ caps ts m es hf hcaps hn hts hb ih ff es' _
    obtain ⟨acs, he, hs, hok⟩ := ih ff
    have hm := hcaps.locality
    refine ⟨.globalBot f ts acs, by simp [AComp.erase, he], ?_, .inl ⟨rfl, .inl rfl⟩⟩
    simp only [okC, Bool.and_eq_true, memb_iff, decide_eq_true_eq, List.all_eq_true, VTy.botOrCap_iff]
    exact ⟨⟨⟨⟨hf, hn⟩, hts⟩, hb⟩, checkVs_of acs ts (hok m (List.suffix_refl _)) hs
      (VWFs.caps (fun _ h => hm.subset h) (ValsTy.regular' hcaps)) hm (List.suffix_refl _)⟩
  case cframe =>
    intros; rename_i ff _ _
    exact ff.elim
  case csub =>
    intro s A Γ Δ es c r m t m' _ hs hw hmm hms ih ff es' hes
    obtain ⟨a, he, hok, hwa⟩ := ih ff es' hes
    exact ⟨a, he, hok, hwa.trans_sub hs hw hmm hms⟩
  case ceff =>
    intro s A Γ Δ es c r m fs _ hinc ih ff es' hes
    exact ih ff es' (fun x h => hes x (hinc x h))
  case cbot =>
    intro s A Γ Δ es c m _ ih ff es' hes
    obtain ⟨a, he, hok, hwa⟩ := ih ff es' hes
    exact ⟨a, he, hok, hwa.bot⟩
  case cplain =>
    intro s A Γ Δ es c t m _ hp ih ff es' hes
    obtain ⟨a, he, hok, hwa⟩ := ih ff es' hes
    exact ⟨a, he, hok, hwa.plain hp⟩
  case vsnil => intros; exact ⟨[], rfl, .nil, fun _ _ => by simp [okVs]⟩
  case vscons =>
    intro s A Γ Δ v t m vs ts m' _ _ hmm ihv ihvs ff
    obtain ⟨a, he, hok, hs, hl⟩ := ihv ff.1
    obtain ⟨as, hes, hss, hoks⟩ := ihvs ff.2
    refine ⟨a :: as, by simp [AVals.erase, he, hes], by simp only [AVals.ty]; exact .cons hs hss,
      fun m'' hm'' => ?_⟩
    simp only [okVs, Bool.and_eq_true, decide_eq_true_eq]
    exact ⟨⟨hok, hl.trans hm''⟩, hoks m'' (hmm.trans hm'')⟩
  case csnil => intros; exact ⟨[], rfl, fun _ _ _ => by simp [checkCs]⟩
  case cscons =>
    intro s A Γ Δ c r m cs rs m' hc _ hmm ihc ihcs ff
    obtain ⟨a, he, hok, hw⟩ := ihc ff.1 r.effects (fun _ h => h)
    obtain ⟨acs, hecs, hokcs⟩ := ihcs ff.2
    refine ⟨a :: acs, by simp [AComps.erase, he, hecs], fun m'' hm'' hs'' => ?_⟩
    simp only [checkCs, Bool.and_eq_true, wideC_iff]
    exact ⟨⟨hok, hw.up hm'' hs'' (CWF.suffix hm'' (CompTy.regular hsig hc))⟩, hokcs m'' (hmm.trans hm'') hs''⟩
  case fnil => intros; exact ⟨[], rfl, rfl, fun _ _ _ => by simp [okFields]⟩
  case fcons =>
    intro s A Γ Δ es c r m fs ts m' tag hc _ hmm ihc ihfs ff es' hes
    obtain ⟨a, he, hok, hw⟩ := ihc ff.1 es' hes
    obtain ⟨as, hefs, hty, hoks⟩ := ihfs ff.2 es' hes
    refine ⟨.mk tag r a :: as, by simp [AFields.erase, he, hefs], by simp [AFields.types, hty],
      fun m'' hm'' hs'' => ?_⟩
    simp only [okFields, Bool.and_eq_true, wideC_iff]
    exact ⟨⟨hok, hw.up hm'' hs'' (CWF.suffix hm'' (CompTy.regular hsig hc))⟩, hoks m'' (hmm.trans hm'') hs''⟩
  case knil => intros; exact ⟨[], rfl, fun _ _ _ => by simp [okCases]⟩
  case kcons =>
    intro pat s A t mv Γ Δ es b r m bs m' hp hb _ hmm ihb ihbs ff es' hes
    obtain ⟨a, he, hok, hw⟩ := ihb ff.1 es' hes
    obtain ⟨as, hecs, hoks⟩ := ihbs ff.2 es' hes
    refine ⟨.mk pat a :: as, by simp [ACases.erase, he, hecs], fun m'' hm'' hs'' => ?_⟩
    simp only [okCases, Bool.and_eq_true, wideC_iff, casePattern?_iff]
    exact ⟨⟨⟨hp, hok⟩, hw.up hm'' hs'' (CWF.suffix hm'' (CompTy.regular hsig hb))⟩,
      hoks m'' (hmm.trans hm'') hs''⟩
  case clmk =>
    intro caps cs s r A Γ Δ es L loc _ h2 _ hloc _ _ ih ff es' hes
    exact clauses_complete hsig h2 hloc ih hes cs (fun _ h => h) ff
  case bbody =>
    intro top s A Γ Δ es b r m l _ ihb htop _ _ ff es' hes
    subst htop
    obtain ⟨a, he, hok, hw⟩ := ihb ff es' hes
    refine ⟨.body a, by simp [ABlock.erase, he], ?_⟩
    simp only [okBlock, Bool.and_eq_true, wideC_iff]
    exact ⟨hok, hw⟩
  case bbind =>
    intro top s A Γ Δ es hd r mh m l ns k _ _ hfit _ ihh ihk htop hwr hms ff es' hes
    subst htop
    obtain ⟨a, he, hok, hw⟩ := ihh ff.1 es' hes
    obtain ⟨ak, hek, hokk⟩ := ihk rfl hwr (hms.trans (List.suffix_append _ _)) ff.2 (capRefs l ns ++ es') (fun x h => by
      simp only [List.mem_append] at h ⊢
      exact h.imp_right (hes x))
    refine ⟨.bind ns a ak, by simp [ABlock.erase, he, hek], ?_⟩
    have hreg := okC_sound hsig hst a hok
    obtain ⟨hw', hfit'⟩ := bindLoc_complete hw (CompTy.regular hsig hreg) hreg.locality hwr hms hfit
    simp only [okBlock, Bool.and_eq_true, wideC_iff, Bool.or_eq_true, decide_eq_true_eq]
    exact ⟨⟨⟨hok, hw'⟩, hfit'⟩, hokk⟩
  case frm => intros; trivial

theorem okC_complete (hst : SigFormed sig) (h : CompTy sig s A Γ Δ es c r m) (hff : FrameFree c) :
    ∃ a : AComp, a.erase = c ∧ okC sig s A Γ Δ es a = true ∧ Widen s a.ty a.loc r m :=
  okC_complete_all hsig hst h hff es (fun _ h => h)

/-- The checker decides typing of frame-free computations up to annotation. -/
theorem okC_iff (hst : SigFormed sig) (hff : FrameFree c) :
    CompTy sig s A Γ Δ es c r m ↔
      ∃ a : AComp, a.erase = c ∧ okC sig s A Γ Δ es a = true ∧ Widen s a.ty a.loc r m :=
  ⟨fun h => okC_complete hsig hst h hff,
   fun ⟨a, he, hok, hw⟩ => he ▸ hw.cast (okC_sound hsig hst a hok)⟩

end

/-! Whole programs. A declaration is annotated with the locality its function value is typed
at, the head result type of its body, and the annotated body. -/

structure ADecl extends FunctionSig where
  loc : Scope
  ret : CTy
  body : AComp

def ADecl.erase (d : ADecl) : Decl := { d.toFunctionSig with body := d.body.erase }

def ADecl.ann (d : ADecl) : AComp := .fn d.loc d.effects d.values d.computations d.ret d.body

def sigWF (sig : Signature) : Bool :=
  decide (sig.capabilities.map Capability.name).Nodup && decide (sig.functions.map FunctionSig.name).Nodup &&
  sig.capabilities.all fun d => decide (d.operations.map Operation.name).Nodup &&
    (d.operations.all fun o => vwfs [] [] o.params && vwf [] [] o.result) && !d.operations.isEmpty

theorem sigWF_iff : sigWF sig = true ↔ sig.WellFormed := by
  simp [sigWF, Signature.WellFormed, vwfs_iff, vwf_iff, and_assoc]

def sigFormedb (sig : Signature) : Bool :=
  sig.functions.all fun fn => cwf (refScope (parameterRefs fn.capabilities)) [] fn.base

theorem sigFormedb_iff : sigFormedb sig = true ↔ SigFormed sig := by
  simp [sigFormedb, SigFormed, cwf_iff]

/-- Checks an annotated program: its signature, then each declaration's body. -/
def checkProgram (caps : List Capability) (ds : List ADecl) : Bool :=
  let sig : Signature := ⟨caps, ds.map ADecl.toFunctionSig⟩
  sigWF sig && sigFormedb sig && ds.all fun d =>
    okC sig (refScope (parameterRefs d.capabilities)) [] [] [] [] d.ann &&
      wideC (refScope (parameterRefs d.capabilities)) d.ann.ty d.ann.loc d.toFunctionSig.base
        (refScope (parameterRefs d.capabilities))

def ADecls.program (caps : List Capability) (ds : List ADecl) : Program := ⟨caps, ds.map ADecl.erase⟩

theorem ADecls.signature (caps : List Capability) (ds : List ADecl) :
    (ADecls.program caps ds).signature = ⟨caps, ds.map ADecl.toFunctionSig⟩ := by
  simp [ADecls.program, Program.signature, ADecl.erase, Function.comp_def]

/-- Soundness for programs: an accepted annotated program erases to a well-typed one. -/
theorem checkProgram_sound (h : checkProgram caps ds = true) : (ADecls.program caps ds).WellTyped := by
  simp only [checkProgram, Bool.and_eq_true, List.all_eq_true, sigWF_iff, sigFormedb_iff, wideC_iff] at h
  obtain ⟨⟨hsig, hst⟩, hds⟩ := h
  rw [← ADecls.signature] at hsig hst hds
  refine ⟨hsig, fun d hd => ?_⟩
  simp only [ADecls.program, List.mem_map] at hd
  obtain ⟨d, hd, rfl⟩ := hd
  obtain ⟨hok, hw⟩ := hds d hd
  exact ⟨d.body.erase_frameFree, hw.cast (okC_sound hsig hst d.ann hok)⟩

theorem exists_map_of {α β : Type} {f : β → α} {P : β → Prop} :
    ∀ {l : List α}, (∀ x ∈ l, ∃ y, f y = x ∧ P y) → ∃ ys : List β, ys.map f = l ∧ ∀ y ∈ ys, P y
  | [], _ => ⟨[], rfl, fun _ h => by cases h⟩
  | x :: l, h => by
    obtain ⟨y, rfl, hy⟩ := h x List.mem_cons_self
    obtain ⟨ys, he, hys⟩ := exists_map_of (fun x hx => h x (List.mem_cons_of_mem _ hx))
    exact ⟨y :: ys, by simp [he], fun z hz => by
      rcases List.mem_cons.mp hz with rfl | hz
      · exact hy
      · exact hys z hz⟩

/-- Completeness for programs: every well-typed program has an accepted annotation. -/
theorem checkProgram_complete {p : Program} (hp : p.WellTyped) :
    ∃ ds : List ADecl, ADecls.program p.capabilities ds = p ∧ checkProgram p.capabilities ds = true := by
  have hsig := hp.1
  have hst := hp.formed
  obtain ⟨ds, he, hds⟩ := exists_map_of (f := ADecl.erase) (l := p.declarations)
    (P := fun d =>
      okC p.signature (refScope (parameterRefs d.capabilities)) [] [] [] [] d.ann = true ∧
      Widen (refScope (parameterRefs d.capabilities)) d.ann.ty d.ann.loc d.toFunctionSig.base
        (refScope (parameterRefs d.capabilities))) (fun d hd => by
    obtain ⟨hff, ht⟩ := hp.2 d hd
    obtain ⟨a, hea, hok, hw⟩ := okC_complete hsig hst ht hff
    cases a <;> simp only [AComp.erase, reduceCtorEq] at hea
    rename_i pc fs vs cs r ab
    simp only [Comp.fn.injEq] at hea
    obtain ⟨rfl, rfl, rfl, hb⟩ := hea
    refine ⟨{ d.toFunctionSig with loc := pc, ret := r, body := ab }, ?_, hok, hw⟩
    cases d; simp [ADecl.erase, hb])
  have hfs : ds.map ADecl.toFunctionSig = p.signature.functions := by
    simp only [Program.signature, ← he, List.map_map]; rfl
  refine ⟨ds, by simp [ADecls.program, he], ?_⟩
  simp only [checkProgram, Bool.and_eq_true, List.all_eq_true, sigWF_iff, sigFormedb_iff, wideC_iff]
  have hsig' : (⟨p.capabilities, ds.map ADecl.toFunctionSig⟩ : Signature) = p.signature := by
    rw [hfs]; rfl
  rw [hsig']
  exact ⟨⟨hsig, hst⟩, fun d hd => hds d hd⟩

/-- The checker decides well-typedness of programs up to annotation. -/
theorem wellTyped_iff_checkProgram {p : Program} :
    p.WellTyped ↔ ∃ ds : List ADecl, ADecls.program p.capabilities ds = p ∧ checkProgram p.capabilities ds = true :=
  ⟨checkProgram_complete, fun ⟨_, he, h⟩ => he ▸ checkProgram_sound h⟩

end Lumo.Soundness.Unified
